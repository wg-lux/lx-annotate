"""Regressions for the hub transfer failures observed on 12 October 2026.

See ``docs/guides/hub-export-workflow.md`` ("Read-only operational findings").

* gc-02: one failed video job lacked SensitiveMeta identity evidence, another
  lacked actual frame provenance. Both were rejected locally before hub
  registration and must stay non-retryable until an operator repairs them.
* gc-02 -> gs-02: an authenticated status request for a job that was never
  registered returned not-found. That probe must not change local state.
* gc-09: certificate issuance lacked its CA/AppRole files. A sender whose
  configured mTLS files are absent must fail closed before any network call.
"""

from __future__ import annotations

import secrets
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from django.utils import timezone
from endoreg_db.models import Center, NetworkNode, RawPdfFile, SensitiveMeta
from endoreg_db.services.video_storage.frame_provenance import MissingFrameAncestry

from lx_annotate.hub.hub_export_contracts import (
    MISSING_PSEUDONYMOUS_IDENTITY_DETAIL,
    HubExportFailureClass,
)
from lx_annotate.hub.hub_export_jobs import _operator_failure_detail
from lx_annotate.hub.hub_export_reconciliation import (
    is_retryable_outbound_failure,
    reconcile_outbound_transfer_job,
    recover_stale_outbound_transfer_jobs,
)
from lx_annotate.hub.hub_export_worker import (
    fetch_remote_transfer_status,
    resolve_hub_transport_config,
    run_outbound_transfer_job,
)
from lx_annotate.models import OutboundHubTransferJob
from tests.hub_payload_helpers import (
    create_hub_sensitive_meta,
    hub_report_pdf_bytes,
    verify_hub_report_artifact,
)
from tests.media_state_helpers import create_report_state

pytestmark = pytest.mark.usefixtures("master_key")

NODE_SECRET = "test-node-secret"


@override_settings(
    LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=False, DJANGO_SALT=secrets.token_hex(32)
)
class ObservedHubTransferFailureTests(TestCase):
    def setUp(self) -> None:
        from endoreg_db.utils.paths import get_runtime_paths

        envelope_tempdir = tempfile.TemporaryDirectory(
            dir=get_runtime_paths().runtime_root
        )
        self.addCleanup(envelope_tempdir.cleanup)
        envelope_root = Path(envelope_tempdir.name)
        recipient_public_path = envelope_root / "hub-recipient.pem"
        recipient_public_path.write_bytes(
            X25519PrivateKey.generate()
            .public_key()
            .public_bytes(
                serialization.Encoding.PEM,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            ),
        )
        envelope_settings = self.settings(
            LX_ANNOTATE_HUB_EXPORT_ENVELOPE_STAGING_DIR=str(
                envelope_root / "envelopes"
            ),
            LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE=str(recipient_public_path),
        )
        envelope_settings.enable()
        self.addCleanup(envelope_settings.disable)

        self.center = Center.objects.create(
            name="Test Center", center_key="test-center"
        )
        self.site_node = NetworkNode.objects.create(
            display_name="Site Node",
            node_key="site-node",
            role=NetworkNode.Role.SITE_NODE,
            owning_center=self.center,
        )
        self.hub_node = NetworkNode.objects.create(
            display_name="Hub Node",
            node_key="hub-node",
            role=NetworkNode.Role.CENTRAL_HUB,
            base_url="https://hub.example/",
            owning_center=self.center,
        )
        self.report = RawPdfFile.objects.create(
            center=self.center,
            state=create_report_state(
                anonymized=True,
                sensitive_meta_processed=True,
                processing_started=True,
                anonymization_validated=True,
            ),
            sensitive_meta=create_hub_sensitive_meta(center=self.center),
            pdf_hash="report-hash-1",
            anonymized_text="Anonymized report text",
            file=ContentFile(hub_report_pdf_bytes("raw"), name="report-1.pdf"),
            processed_file=ContentFile(
                hub_report_pdf_bytes("processed"),
                name="report-1-processed.pdf",
            ),
        )
        verify_hub_report_artifact(self.report)
        self.job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__report-hash-1__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.QUEUED,
        )

    def _run_without_network(
        self,
    ) -> tuple[OutboundHubTransferJob, MagicMock, MagicMock]:
        with (
            patch("lx_annotate.hub.hub_export_worker.requests.post") as post,
            patch("lx_annotate.hub.hub_export_worker.requests.get") as get,
        ):
            result = run_outbound_transfer_job(
                outbound_job_id=str(self.job.pk),
                source_node_key=self.site_node.node_key,
                source_secret=NODE_SECRET,
            )
        result.refresh_from_db()
        return result, post, get

    def _assert_local_non_retryable_rejection(
        self, result: OutboundHubTransferJob, post: MagicMock, get: MagicMock
    ) -> None:
        self.assertEqual(result.pk, self.job.pk)
        self.assertEqual(result.transfer_key, self.job.transfer_key)
        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(
            result.failure_class, HubExportFailureClass.CONFIGURATION_REJECTION
        )
        self.assertEqual(result.retry_count, 0)
        self.assertIsNone(result.registration_started_at)
        self.assertFalse(is_retryable_outbound_failure(result))
        post.assert_not_called()
        get.assert_not_called()

    # gc-02: missing identity evidence -------------------------------------

    def test_missing_identity_evidence_is_rejected_before_registration(self) -> None:
        meta = self.report.sensitive_meta
        assert meta is not None
        # Reproduce the legacy row: no pseudonymous patient/examination linkage.
        SensitiveMeta.objects.filter(pk=meta.pk).update(
            pseudo_patient=None, pseudo_examination=None
        )

        result, post, get = self._run_without_network()

        self._assert_local_non_retryable_rejection(result, post, get)
        self.assertIn(MISSING_PSEUDONYMOUS_IDENTITY_DETAIL, result.last_error)
        # The operator sees a repair instruction, not the raw exception text.
        self.assertIn(
            "Pseudonymous patient and examination identities are missing",
            _operator_failure_detail(result),
        )
        meta.refresh_from_db()
        self.assertIsNone(meta.pseudo_patient_id)
        self.assertIsNone(meta.pseudo_examination_id)

    # gc-02: missing actual frame provenance -------------------------------

    def test_missing_frame_ancestry_is_rejected_before_registration(self) -> None:
        # The worker branch is resource-agnostic; the error is raised by
        # endoreg_db's frame provenance resolver during payload preparation.
        with patch(
            "lx_annotate.hub.hub_export_worker.build_transfer_payload",
            side_effect=MissingFrameAncestry(
                "Actual frame provenance is unavailable for this recording"
            ),
        ):
            result, post, get = self._run_without_network()

        self._assert_local_non_retryable_rejection(result, post, get)
        self.assertEqual(
            result.last_error,
            "Hub transfer configuration or payload rejected: "
            "Actual frame provenance is unavailable for this recording",
        )
        self.assertIn(
            "Transfer prüfen erneut ausführen", _operator_failure_detail(result)
        )

    # Both gc-02 failures: the stale sweep must not retry them --------------

    def test_stale_sweep_does_not_retry_or_probe_locally_rejected_jobs(self) -> None:
        stale = timezone.now() - timedelta(days=30)
        error = (
            "Hub transfer configuration or payload rejected: "
            "Actual frame provenance is unavailable for this recording"
        )
        OutboundHubTransferJob.objects.filter(pk=self.job.pk).update(
            local_status=OutboundHubTransferJob.LocalStatus.FAILED,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            last_error=error,
            last_attempt_at=stale,
            queued_at=stale,
        )
        before = OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get()

        with (
            patch(
                "lx_annotate.hub.hub_export_reconciliation._redispatch_outbound_job"
            ) as redispatch,
            patch("lx_annotate.hub.hub_export_worker.requests.get") as get,
            patch("lx_annotate.hub.hub_export_worker.requests.post") as post,
        ):
            summary = recover_stale_outbound_transfer_jobs(
                source_node_key=self.site_node.node_key,
                source_secret=NODE_SECRET,
            )

        self.assertEqual(summary["redispatched"], 0)
        self.assertEqual(summary["skipped"], 1)
        redispatch.assert_not_called()
        get.assert_not_called()
        post.assert_not_called()
        self.assertEqual(
            OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get(),
            before,
        )

    # gc-02 -> gs-02: status probe for an unregistered transfer ------------

    def _not_found_response(self) -> MagicMock:
        response = MagicMock(spec=requests.Response)
        response.status_code = 404
        response.content = b'{"detail": "Not found."}'
        response.json.return_value = {"detail": "Not found."}
        return response

    def test_status_probe_for_unregistered_transfer_raises_not_found(self) -> None:
        with patch(
            "lx_annotate.hub.hub_export_worker.requests.get",
            return_value=self._not_found_response(),
        ) as get:
            with self.assertRaisesMessage(
                requests.HTTPError, "Hub transfer request rejected with HTTP 404"
            ) as raised:
                fetch_remote_transfer_status(
                    outbound_job=self.job,
                    source_node=self.site_node,
                    secret=NODE_SECRET,
                    request_timeout_s=5,
                )
        get.assert_called_once()
        self.assertTrue(
            get.call_args.args[0].endswith(f"{self.job.transfer_key}/status/")
        )
        self.assertNotIn(NODE_SECRET, str(raised.exception))

    def test_not_found_status_does_not_change_a_recent_inflight_job(self) -> None:
        OutboundHubTransferJob.objects.filter(pk=self.job.pk).update(
            local_status=OutboundHubTransferJob.LocalStatus.REGISTERING,
            last_attempt_at=timezone.now(),
        )
        before = OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get()

        with patch(
            "lx_annotate.hub.hub_export_worker.requests.get",
            return_value=self._not_found_response(),
        ):
            reconcile_outbound_transfer_job(
                outbound_job_id=str(self.job.pk),
                source_node_key=self.site_node.node_key,
                source_secret=NODE_SECRET,
            )

        # Not-found is not evidence of success or of a terminal failure.
        self.assertEqual(
            OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get(),
            before,
        )

    # gc-09: configured mTLS material is absent on the host -----------------

    def test_absent_mtls_files_fail_closed_before_registration(self) -> None:
        for missing in ("cert", "key", "ca"):
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as tmp:
                files = {
                    name: Path(tmp) / f"{name}.pem" for name in ("cert", "key", "ca")
                }
                for name, path in files.items():
                    if name != missing:
                        path.write_text("test", encoding="utf-8")
                OutboundHubTransferJob.objects.filter(pk=self.job.pk).update(
                    local_status=OutboundHubTransferJob.LocalStatus.QUEUED,
                    failure_class="",
                    last_error="",
                    retry_count=0,
                )
                with override_settings(
                    LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=True,
                    LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE=str(files["cert"]),
                    LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE=str(files["key"]),
                    LX_ANNOTATE_HUB_EXPORT_CA_FILE=str(files["ca"]),
                ):
                    with self.assertRaisesMessage(
                        ValueError, "must point to a readable regular file"
                    ):
                        resolve_hub_transport_config()
                    result, post, get = self._run_without_network()

                self._assert_local_non_retryable_rejection(result, post, get)
                self.assertIn(str(files[missing]), result.last_error)
