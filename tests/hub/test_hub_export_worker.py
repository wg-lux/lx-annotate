# pyright: reportIndexIssue=false, reportArgumentType=false
from __future__ import annotations

import hashlib
import json
import os
import secrets
import tempfile
from collections.abc import Iterable
from pathlib import Path
from subprocess import TimeoutExpired
from typing import cast
from unittest.mock import MagicMock, patch

import pytest
import requests
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from endoreg_db.exceptions import InsufficientStorageError, MediaOperationDeferred
from endoreg_db.models import Center, NetworkNode, RawPdfFile
from endoreg_db.services.media.state import update_media_state
from endoreg_db.services.video_storage.contracts import VideoStorageNormalizationError
from lx_dtypes.models.contracts.hub_media_envelope import (
    HubMediaEnvelopeMetadata,
    HubMediaEnvelopeReceipt,
)

from lx_annotate.hub.hub_export_contracts import HubExportFailureClass
from lx_annotate.hub.hub_export_status import (
    mark_outbound_job_failure,
    validate_envelope_receipt,
)
from lx_annotate.hub.hub_export_worker import (
    CiphertextUploadStream,
    RemoteTransferIntegrityError,
    RemoteTransferStatusPayload,
    apply_remote_status,
    outbound_job_execution,
    resolve_hub_request_timeout_seconds,
    resolve_hub_transport_config,
    resolve_outbound_node_secret,
    run_outbound_transfer_job,
)
from lx_annotate.models import OutboundHubTransferJob
from tests.hub_payload_helpers import (
    create_hub_sensitive_meta,
    hub_report_pdf_bytes,
    hub_transfer_status_payload,
    verify_hub_report_artifact,
)
from tests.media_state_helpers import create_report_state

pytestmark = pytest.mark.usefixtures("master_key")


@override_settings(
    LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=False, DJANGO_SALT=secrets.token_hex(32)
)
class HubExportWorkerTests(TestCase):
    def setUp(self) -> None:
        from endoreg_db.utils.paths import get_runtime_paths

        self.envelope_tempdir = tempfile.TemporaryDirectory(
            dir=get_runtime_paths().runtime_root
        )
        self.addCleanup(self.envelope_tempdir.cleanup)
        envelope_root = Path(self.envelope_tempdir.name)
        recipient_key = X25519PrivateKey.generate()
        recipient_public_path = envelope_root / "hub-recipient.pem"
        recipient_public_path.write_bytes(
            recipient_key.public_key().public_bytes(
                serialization.Encoding.PEM,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            ),
        )
        settings_override = self.settings(
            LX_ANNOTATE_HUB_EXPORT_ENVELOPE_STAGING_DIR=str(
                envelope_root / "envelopes",
            ),
            LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE=str(recipient_public_path),
        )
        settings_override.enable()
        self.addCleanup(settings_override.disable)
        self.center = Center.objects.create(
            name="Test Center",
            center_key="test-center",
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
        self.report_state = create_report_state(
            anonymized=True,
            sensitive_meta_processed=True,
            processing_started=True,
            anonymization_validated=True,
        )
        self.report = RawPdfFile.objects.create(
            center=self.center,
            state=self.report_state,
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
        )

    @patch("lx_annotate.hub.hub_export_worker.requests.get")
    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_legacy_identity_hashes_block_before_network(
        self, post_mock: MagicMock, get_mock: MagicMock
    ) -> None:
        meta = self.report.sensitive_meta
        assert meta is not None
        identity = (meta.patient_hash, meta.examination_hash)
        with patch(
            "lx_annotate.hub.hub_export_worker.build_transfer_payload",
            return_value={
                "resource_rows": {"sensitive_meta": {"patient_hash": meta.patient_hash}}
            },
        ):
            run_outbound_transfer_job(
                outbound_job_id=str(self.job.pk),
                source_node_key=self.site_node.node_key,
                source_secret="test-node-secret",
            )
        self.job.refresh_from_db()
        self.assertEqual(self.job.failure_class, "configuration_rejection")
        self.assertIn("must remain on the source", self.job.last_error)
        post_mock.assert_not_called()
        get_mock.assert_not_called()
        meta.refresh_from_db()
        self.assertEqual(identity, (meta.patient_hash, meta.examination_hash))

    def test_ciphertext_upload_stream_rejects_oversized_envelope_header(self) -> None:
        ciphertext_path = Path(self.envelope_tempdir.name) / "ciphertext.bin"
        ciphertext_path.write_bytes(b"ciphertext")

        with self.assertRaisesRegex(ValueError, "header limit"):
            CiphertextUploadStream(
                media_path=ciphertext_path,
                media_role="processed",
                envelope_json="x" * (4 * 1024 + 1),
            )

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_transient_local_upload_failures_stay_retryable(
        self, post_mock: MagicMock
    ) -> None:
        for error in (
            MediaOperationDeferred("Exclusive writer is active"),
            InsufficientStorageError("Insufficient disk space"),
            TimeoutError("Timed out waiting for advisory lock"),
        ):
            with self.subTest(error=type(error).__name__):
                OutboundHubTransferJob.objects.filter(pk=self.job.pk).update(
                    local_status=OutboundHubTransferJob.LocalStatus.QUEUED,
                    failure_class="",
                    retry_count=0,
                    remote_transfer_id="",
                )
                self.job.refresh_from_db()
                post_mock.reset_mock()
                post_mock.return_value = MagicMock(
                    status_code=201,
                    json=MagicMock(
                        return_value=hub_transfer_status_payload(
                            job=self.job,
                            source_node_key=self.site_node.node_key,
                            remote_transfer_id="remote-transient",
                            transfer_status="awaiting_media",
                            processing_decision="pending",
                        )
                    ),
                )
                with patch(
                    "lx_annotate.hub.hub_export_worker._prepare_media_envelope",
                    side_effect=error,
                ):
                    result = run_outbound_transfer_job(
                        outbound_job_id=str(self.job.pk),
                        source_node_key=self.site_node.node_key,
                        source_secret="test-node-secret",
                    )

                result.refresh_from_db()
                self.assertEqual(
                    result.local_status, OutboundHubTransferJob.LocalStatus.FAILED
                )
                self.assertEqual(
                    result.failure_class, HubExportFailureClass.TRANSIENT_RETRY
                )
                self.assertEqual(result.retry_count, 1)
                self.assertIn(str(error), result.last_error)
                post_mock.assert_called_once()  # Registered, media never sent.

    def test_preparation_failures_are_persisted_without_network_or_identity_change(
        self,
    ) -> None:
        timeout = VideoStorageNormalizationError("Timestamp probe timed out")
        timeout.__cause__ = TimeoutExpired("ffprobe", 3600)
        for error, expected_class, retries in [
            (
                MediaOperationDeferred("Exclusive writer is active"),
                HubExportFailureClass.TRANSIENT_RETRY,
                1,
            ),
            (timeout, HubExportFailureClass.TRANSIENT_RETRY, 1),
            (
                VideoStorageNormalizationError("Invalid timestamps"),
                HubExportFailureClass.CONFIGURATION_REJECTION,
                0,
            ),
        ]:
            with self.subTest(error=type(error).__name__, detail=str(error)):
                self.job.local_status = OutboundHubTransferJob.LocalStatus.QUEUED
                self.job.retry_count = 0
                self.job.save(update_fields=["local_status", "retry_count"])
                identity = self.job.transfer_key
                with (
                    patch(
                        "lx_annotate.hub.hub_export_worker.build_transfer_payload",
                        side_effect=error,
                    ),
                    patch("lx_annotate.hub.hub_export_worker.requests.post") as post,
                    patch("lx_annotate.hub.hub_export_worker.requests.get") as get,
                ):
                    result = run_outbound_transfer_job(
                        outbound_job_id=str(self.job.pk),
                        source_node_key=self.site_node.node_key,
                        source_secret="test-node-secret",
                    )
                result.refresh_from_db()
                self.assertEqual(result.pk, self.job.pk)
                self.assertEqual(result.transfer_key, identity)
                self.assertEqual(
                    result.local_status, OutboundHubTransferJob.LocalStatus.FAILED
                )
                self.assertEqual(result.failure_class, expected_class)
                self.assertEqual(result.retry_count, retries)
                self.assertIn(str(error), result.last_error)
                self.assertIsNotNone(result.last_attempt_at)
                post.assert_not_called()
                get.assert_not_called()

    def _remote_status(
        self,
        *,
        transfer_status: str,
        processing_decision: str,
    ) -> dict[str, str]:
        return hub_transfer_status_payload(
            job=self.job,
            source_node_key=self.site_node.node_key,
            remote_transfer_id="remote-transfer-1",
            transfer_status=transfer_status,
            processing_decision=processing_decision,
        )

    def _applied_payload(
        self,
        upload_stream: CiphertextUploadStream,
    ) -> dict[str, object]:
        envelope = HubMediaEnvelopeMetadata.model_validate_json(
            upload_stream.envelope_json,
        )
        ciphertext = upload_stream.media_path.read_bytes()
        receipt = HubMediaEnvelopeReceipt(
            transfer_key=envelope.transfer_key,
            source_node_key=envelope.source_node_key,
            source_center_key=envelope.source_center_key,
            target_node_key=envelope.target_node_key,
            resource_kind=envelope.resource_kind,
            resource_hash=envelope.resource_hash,
            processed_media_hash=envelope.processed_media_hash,
            plaintext_sha256=envelope.plaintext_sha256,
            plaintext_size=envelope.plaintext_size,
            recipient_key_id=envelope.recipient_key_id,
            ciphertext_sha256=hashlib.sha256(ciphertext).hexdigest(),
            ciphertext_size=len(ciphertext),
            envelope_fingerprint_sha256=envelope.envelope_fingerprint_sha256(),
            receiver_transfer_id="remote-transfer-1",
            processing_decision="skip_processing_preserved_state",
        )
        return {
            **self._remote_status(
                transfer_status="applied",
                processing_decision="skip_processing_preserved_state",
            ),
            "envelope_receipt": receipt.model_dump(mode="json"),
        }

    def test_resolve_outbound_node_secret_requires_explicit_or_env_value(self):
        with self.assertRaisesMessage(ValueError, "Missing outbound hub node secret"):
            resolve_outbound_node_secret(source_node_key="site-node")

    def test_resolve_outbound_node_secret_reads_secret_file(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            secret_file = Path(tmpdir) / "node-secret"
            secret_file.write_text("file-secret\n", encoding="utf-8")
            with patch.dict(
                os.environ,
                {"LX_ANNOTATE_HUB_SOURCE_NODE_SECRET_FILE": str(secret_file)},
                clear=False,
            ):
                self.assertEqual(
                    resolve_outbound_node_secret(source_node_key="site-node"),
                    "file-secret",
                )

    @override_settings(
        LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=True,
        LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE="",
        LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE="",
    )
    def test_hub_transport_fails_closed_without_client_identity(self):
        with self.assertRaisesMessage(ValueError, "requires mTLS"):
            resolve_hub_transport_config()

    def test_hub_transport_supplies_client_identity_and_private_ca(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cert_file = Path(tmpdir) / "client.crt"
            key_file = Path(tmpdir) / "client.key"
            ca_file = Path(tmpdir) / "hub-ca.crt"
            for path in (cert_file, key_file, ca_file):
                path.write_text("test", encoding="utf-8")
            with override_settings(
                LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=True,
                LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE=str(cert_file),
                LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE=str(key_file),
                LX_ANNOTATE_HUB_EXPORT_CA_FILE=str(ca_file),
            ):
                transport = resolve_hub_transport_config()

        self.assertEqual(transport.cert, (str(cert_file), str(key_file)))
        self.assertEqual(transport.verify, str(ca_file))

    @override_settings(LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS=21600)
    def test_hub_request_timeout_defaults_to_long_running_transfer_budget(self):
        self.assertEqual(resolve_hub_request_timeout_seconds(), 21600)
        self.assertEqual(resolve_hub_request_timeout_seconds(45), 45)

    @override_settings(LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS=0)
    def test_hub_request_timeout_rejects_non_positive_configuration(self):
        with self.assertRaisesMessage(ValueError, "must be positive"):
            resolve_hub_request_timeout_seconds()

    def test_run_outbound_transfer_job_records_non_https_configuration_rejection(
        self,
    ) -> None:
        self.hub_node.base_url = "http://hub.example/"
        self.hub_node.save(update_fields=["base_url", "updated_at"])

        with self.assertLogs("lx_annotate.hub_export.audit", level="INFO") as logs:
            result = run_outbound_transfer_job(
                outbound_job_id=str(self.job.id),
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(result.retry_count, 0)
        self.assertIn("must use https", result.last_error)
        event = json.loads(logs.records[-1].getMessage())
        self.assertEqual(event["failure_class"], "configuration_rejection")
        self.assertEqual(event["attempt_number"], 1)

    @override_settings(LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE="")
    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_missing_recipient_key_blocks_before_registration(
        self,
        post_mock: MagicMock,
    ) -> None:
        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(
            result.failure_class,
            OutboundHubTransferJob.FailureClass.CONFIGURATION_REJECTION,
        )
        self.assertIn("recipient key", result.last_error)
        post_mock.assert_not_called()

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_registers_and_uploads_processed_media(
        self,
        post_mock: MagicMock,
    ):
        register_response = MagicMock()
        register_response.json.return_value = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        register_response.raise_for_status.return_value = None

        upload_response = MagicMock()
        upload_response.json.side_effect = lambda: self._applied_payload(
            post_mock.call_args.kwargs["data"],
        )
        upload_response.raise_for_status.return_value = None

        meta = self.report.sensitive_meta
        assert meta is not None
        committed_identity = (meta.patient_hash, meta.examination_hash)
        responses = iter((register_response, upload_response))

        def post_after_erasure(*args: object, **kwargs: object) -> MagicMock:
            meta.refresh_from_db()
            self.assertIsNotNone(meta.direct_identifiers_cleared_at)
            self.assertIsNone(meta.patient_first_name)
            self.assertIsNone(meta.patient_dob)
            self.assertFalse(meta.examiners.exists())
            self.assertEqual(
                (meta.patient_hash, meta.examination_hash), committed_identity
            )
            return next(responses)

        post_mock.side_effect = post_after_erasure

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(
            result.local_status,
            OutboundHubTransferJob.LocalStatus.COMPLETED,
        )
        self.assertEqual(result.remote_transfer_status, "applied")
        self.assertEqual(result.remote_transfer_id, "remote-transfer-1")
        assert result.envelope_receipt is not None
        self.assertEqual(
            result.envelope_receipt["receiver_transfer_id"],
            "remote-transfer-1",
        )
        self.assertEqual(post_mock.call_count, 2)
        self.assertEqual(post_mock.call_args_list[0].kwargs["timeout"], 21600)
        self.assertEqual(post_mock.call_args_list[1].kwargs["timeout"], 21600)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    @patch(
        "lx_annotate.hub.hub_export_worker.clear_sensitive_meta_direct_identifiers",
        side_effect=ValueError("Identifier erasure failed"),
    )
    def test_erasure_failure_blocks_registration(
        self,
        erase_mock: MagicMock,
        post_mock: MagicMock,
    ) -> None:
        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )
        erase_mock.assert_called_once()
        post_mock.assert_not_called()
        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertIn("Identifier erasure failed", result.last_error)

    def test_failed_acknowledgements_always_persist_a_reason(self) -> None:
        for status in ("failed", "inconsistent", "lost"):
            for detail in (None, "  ", "Receiver could not verify processed media"):
                with self.subTest(status=status, detail=detail):
                    self.job.local_status = self.job.LocalStatus.UPLOADING
                    self.job.failure_class = ""
                    self.job.last_error = "old attempt"
                    self.job.remote_transfer_status = ""
                    self.job.save()
                    payload = self._remote_status(
                        transfer_status=status,
                        processing_decision="wait_for_missing_media",
                    )
                    if detail is not None:
                        payload["status_detail"] = detail
                    apply_remote_status(
                        self.job,
                        cast(RemoteTransferStatusPayload, payload),
                        expected_source_node_key=self.site_node.node_key,
                    )
                    self.job.refresh_from_db()
                    self.assertEqual(self.job.local_status, self.job.LocalStatus.FAILED)
                    self.assertEqual(
                        self.job.last_error,
                        detail
                        if detail and detail.strip()
                        else f"Hub reported transfer status {status!r}.",
                    )

    def test_repeated_acknowledgements_preserve_existing_diagnostics(self) -> None:
        for status in ("running", "awaiting_media", "failed"):
            with self.subTest(status=status):
                self.job.local_status = self.job.LocalStatus.REGISTERING
                self.job.failure_class = ""
                self.job.last_error = ""
                self.job.save()
                payload = self._remote_status(
                    transfer_status=status,
                    processing_decision="wait_for_missing_media",
                )
                if status == "failed":
                    payload["status_detail"] = "Receiver media verification failed"
                apply_remote_status(
                    self.job,
                    cast(RemoteTransferStatusPayload, payload),
                    expected_source_node_key=self.site_node.node_key,
                )
                original = (
                    OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get()
                )
                payload.pop("status_detail", None)
                with patch(
                    "lx_annotate.hub.hub_export_status.emit_hub_export_audit_event"
                ) as audit:
                    apply_remote_status(
                        self.job,
                        cast(RemoteTransferStatusPayload, payload),
                        expected_source_node_key=self.site_node.node_key,
                    )
                    audit.assert_not_called()
                self.assertEqual(
                    OutboundHubTransferJob.objects.filter(pk=self.job.pk)
                    .values()
                    .get(),
                    original,
                )

    def test_blank_local_failure_reason_is_explicit(self) -> None:
        mark_outbound_job_failure(
            self.job,
            error_message="  ",
            source_node_key=self.site_node.node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
        )
        self.job.refresh_from_db()
        self.assertEqual(self.job.local_status, self.job.LocalStatus.FAILED)
        self.assertIn("configuration_rejection", self.job.last_error)
        self.assertIn("no failure detail was supplied", self.job.last_error)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_invalid_timeout_is_persisted_before_network_dispatch(
        self, post_mock
    ) -> None:
        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
            request_timeout_s=0,
        )
        result.refresh_from_db()
        self.assertEqual(result.local_status, self.job.LocalStatus.FAILED)
        self.assertIn("request_timeout_s must be positive", result.last_error)
        post_mock.assert_not_called()

    def _register_over_mtls(self, *, expired=False, wrong_ca=False):
        from concurrent.futures import ThreadPoolExecutor
        from http.server import BaseHTTPRequestHandler, HTTPServer

        from tests.hub.test_hub_export_mtls_integration import (
            _create_certificate_paths,
            _server_context,
        )

        received = []

        class Receiver(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers["Content-Length"]))
                received.append((self.path, len(body)))
                self.send_response_only(201)
                self.end_headers()
                self.wfile.write(b"invalid json")

        paths = _create_certificate_paths(Path(self.envelope_tempdir.name))
        with (
            HTTPServer(("127.0.0.1", 0), Receiver) as server,
            self.settings(
                LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=True,
                LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE=(
                    paths.expired_client_certificate
                    if expired
                    else paths.valid_client_certificate
                ),
                LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE=(
                    paths.expired_client_key if expired else paths.valid_client_key
                ),
                LX_ANNOTATE_HUB_EXPORT_CA_FILE=paths.wrong_ca if wrong_ca else paths.ca,
            ),
            patch.dict(os.environ, {"no_proxy": "127.0.0.1"}),
        ):
            server.timeout = 5
            server.socket = _server_context(paths).wrap_socket(
                server.socket, server_side=True
            )
            self.hub_node.base_url = f"https://127.0.0.1:{server.server_port}/"
            self.hub_node.save(update_fields=["base_url"])
            with ThreadPoolExecutor(max_workers=1) as pool:
                request = pool.submit(server.handle_request)
                result = run_outbound_transfer_job(
                    outbound_job_id=str(self.job.id),
                    source_node_key=self.site_node.node_key,
                    source_secret=secrets.token_hex(32),
                    request_timeout_s=5,
                )
                request.result(timeout=6)
        result.refresh_from_db()
        if expired or wrong_ca:
            self.assertEqual(received, [])
            self.assertIn("SSL", result.last_error)
        else:
            self.assertEqual(received[0][0], "/api/media/hub/transfers/")
            self.assertGreater(received[0][1], 0)
        return result

    def test_expired_client_blocks_registration(self) -> None:
        self._register_over_mtls(expired=True)

    def test_untrusted_server_blocks_registration(self) -> None:
        self._register_over_mtls(wrong_ca=True)

    def test_invalid_registration_json_is_persisted(self) -> None:
        result = self._register_over_mtls()
        self.assertEqual(result.local_status, self.job.LocalStatus.FAILED)
        self.assertIn("acknowledgement contains invalid JSON", result.last_error)
        self.assertEqual(
            result.failure_class, HubExportFailureClass.CONFIGURATION_REJECTION
        )

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_non_object_acknowledgements_are_persisted(self, post_mock) -> None:
        for payload in (None, [], "invalid"):
            with self.subTest(payload=payload):
                self.job.local_status = self.job.LocalStatus.MARKED
                self.job.failure_class = ""
                self.job.save()
                post_mock.return_value = MagicMock(status_code=201)
                post_mock.return_value.json.return_value = payload
                result = run_outbound_transfer_job(
                    outbound_job_id=str(self.job.id),
                    source_node_key=self.site_node.node_key,
                    source_secret="super-secret",
                )
                result.refresh_from_db()
                self.assertEqual(result.local_status, self.job.LocalStatus.FAILED)
                self.assertIn(
                    "acknowledgement must be a JSON object", result.last_error
                )

    @patch("lx_annotate.hub.hub_export_worker.cleanup_persisted_hub_export_envelope")
    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_cleanup_failure_preserves_original_durable_failure(
        self, post_mock, cleanup_mock
    ) -> None:
        cleanup_mock.side_effect = OSError("Envelope cleanup failed")
        for status_code in (400, 403, 409):
            with self.subTest(status_code=status_code):
                self.job.local_status = self.job.LocalStatus.MARKED
                self.job.failure_class = ""
                self.job.last_error = ""
                self.job.save()
                post_mock.return_value = MagicMock(status_code=status_code)
                with self.assertRaisesMessage(OSError, "Envelope cleanup failed"):
                    run_outbound_transfer_job(
                        outbound_job_id=str(self.job.id),
                        source_node_key=self.site_node.node_key,
                        source_secret="super-secret",
                    )
                self.job.refresh_from_db()
                self.assertEqual(self.job.local_status, self.job.LocalStatus.FAILED)
                self.assertIn(
                    "canonical replay conflict"
                    if status_code == 409
                    else f"HTTP {status_code}",
                    self.job.last_error,
                )
                self.assertNotIn("cleanup failed", self.job.last_error)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_invalid_receipt_values_are_not_persisted(self, post_mock) -> None:
        post_mock.return_value = MagicMock(status_code=201)
        post_mock.return_value.json.return_value = {
            **self._remote_status(
                transfer_status="applied",
                processing_decision="skip_processing_preserved_state",
            ),
            "envelope_receipt": {"ciphertext_size": "private-receiver-value"},
        }
        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )
        result.refresh_from_db()
        self.assertEqual(
            result.failure_class, HubExportFailureClass.INTEGRITY_INCONSISTENCY
        )
        self.assertIn("Hub envelope receipt is invalid", result.last_error)
        self.assertNotIn("private-receiver-value", result.last_error)
        self.assertIsNone(result.envelope_receipt)

    def test_applied_status_without_validated_receipt_is_rejected(self) -> None:
        self.job.local_status = OutboundHubTransferJob.LocalStatus.REGISTERING
        self.job.save(update_fields=["local_status", "updated_at"])
        applied = self._remote_status(
            transfer_status="applied",
            processing_decision="skip_processing_preserved_state",
        )

        with self.assertRaisesMessage(
            RemoteTransferIntegrityError,
            "validated envelope receipt",
        ):
            apply_remote_status(
                self.job,
                cast(RemoteTransferStatusPayload, applied),
                expected_source_node_key=self.site_node.node_key,
            )

        self.job.refresh_from_db()
        self.assertEqual(
            self.job.local_status,
            OutboundHubTransferJob.LocalStatus.REGISTERING,
        )
        self.assertIsNone(self.job.envelope_receipt)

    def _verified_acknowledgement(
        self,
    ) -> tuple[RemoteTransferStatusPayload, HubMediaEnvelopeReceipt]:
        from lx_annotate.hub.hub_export_envelope import (
            resolve_hub_export_envelope_config,
        )
        from lx_annotate.hub.hub_export_worker import _prepare_media_envelope

        prepared = _prepare_media_envelope(
            outbound_job=self.job,
            source_node=self.site_node,
            config=resolve_hub_export_envelope_config(),
        )
        self.addCleanup(prepared.cleanup)
        payload = cast(
            RemoteTransferStatusPayload,
            self._applied_payload(
                CiphertextUploadStream(
                    media_path=prepared.ciphertext_path,
                    media_role="processed",
                    envelope_json=prepared.envelope.model_dump_json(),
                )
            ),
        )
        # Wire receipts may omit defaulted fields; typed validation canonicalizes them.
        assert "envelope_receipt" in payload
        for field in ("profile", "media_role", "transfer_mode", "verified"):
            payload["envelope_receipt"].pop(field)
        return payload, validate_envelope_receipt(
            response_data=payload, prepared=prepared
        )

    def _mark_job_uploading(self) -> None:
        """Acknowledgements are accepted only for transfers that were dispatched."""
        self.job.local_status = OutboundHubTransferJob.LocalStatus.UPLOADING
        self.job.save(update_fields=["local_status"])

    def test_completion_replay_and_stale_failure_preserve_durable_success(self) -> None:
        self.job.local_cleanup_policy = (
            self.job.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY
        )
        self.job.save(update_fields=["local_cleanup_policy"])
        self._mark_job_uploading()
        stale = OutboundHubTransferJob.objects.get(pk=self.job.pk)
        payload, receipt = self._verified_acknowledgement()
        apply_remote_status(
            self.job,
            payload,
            expected_source_node_key=self.site_node.node_key,
            validated_receipt=receipt,
        )
        original = OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get()
        with patch(
            "lx_annotate.hub.hub_export_status.emit_hub_export_audit_event"
        ) as audit:
            for response in (
                payload,
                self._remote_status(
                    transfer_status="awaiting_media",
                    processing_decision="wait_for_missing_media",
                ),
            ):
                apply_remote_status(
                    stale,
                    cast(RemoteTransferStatusPayload, response),
                    expected_source_node_key=self.site_node.node_key,
                    validated_receipt=receipt if response is payload else None,
                )
            mark_outbound_job_failure(
                stale,
                error_message="delayed timeout",
                source_node_key=self.site_node.node_key,
                failure_class=HubExportFailureClass.TRANSIENT_RETRY,
            )
            audit.assert_not_called()
        self.assertEqual(
            OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get(),
            original,
        )

    def test_conflicting_completed_receipt_is_rejected_without_mutation(self) -> None:
        self._mark_job_uploading()
        payload, receipt = self._verified_acknowledgement()
        apply_remote_status(
            self.job,
            payload,
            expected_source_node_key=self.site_node.node_key,
            validated_receipt=receipt,
        )
        original = OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get()
        changed = receipt.model_copy(update={"ciphertext_sha256": "f" * 64})
        payload["envelope_receipt"] = changed.model_dump(mode="json")
        with self.assertRaisesRegex(RemoteTransferIntegrityError, "cannot change"):
            apply_remote_status(
                self.job,
                payload,
                expected_source_node_key=self.site_node.node_key,
                validated_receipt=changed,
            )
        self.assertEqual(
            OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get(),
            original,
        )

    def test_acknowledgement_identity_and_status_fail_before_mutation(self) -> None:
        payload, receipt = self._verified_acknowledgement()
        original = OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get()
        for field, value in (
            ("id", "another-receiver"),
            ("transfer_status", "unknown"),
            ("processing_decision", "another-decision"),
        ):
            with (
                self.subTest(field=field),
                self.assertRaises(RemoteTransferIntegrityError),
            ):
                apply_remote_status(
                    self.job,
                    cast(RemoteTransferStatusPayload, {**payload, field: value}),
                    expected_source_node_key=self.site_node.node_key,
                    validated_receipt=receipt,
                )
            self.assertEqual(
                OutboundHubTransferJob.objects.filter(pk=self.job.pk).values().get(),
                original,
            )

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_streams_processed_media_upload(
        self,
        post_mock: MagicMock,
    ):
        register_response = MagicMock()
        register_response.json.return_value = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        register_response.raise_for_status.return_value = None

        upload_response = MagicMock()
        upload_response.json.side_effect = lambda: self._applied_payload(
            post_mock.call_args.kwargs["data"],
        )
        upload_response.raise_for_status.return_value = None

        responses = iter([register_response, upload_response])
        captured_upload: dict[str, object] = {}

        def _post_side_effect(
            *args: object,
            **kwargs: object,
        ) -> object:
            captured_upload["kwargs"] = kwargs
            headers = cast(dict[str, object], kwargs.get("headers", {}))
            content_type = str(
                headers.get("Content-Type", headers.get("content-type", "")),
            )
            if content_type == "application/octet-stream":
                body_chunks = list(cast("Iterable[bytes]", kwargs["data"]))
                captured_upload["kwargs"] = kwargs
                captured_upload["body"] = b"".join(body_chunks)
            return next(responses)

        post_mock.side_effect = _post_side_effect

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(
            result.local_status,
            OutboundHubTransferJob.LocalStatus.COMPLETED,
        )
        upload_kwargs = cast(dict[str, object], captured_upload["kwargs"])
        self.assertIn("body", captured_upload)
        self.assertIn("headers", upload_kwargs)
        body = cast(bytes, captured_upload["body"])
        headers = cast(dict[str, str], upload_kwargs["headers"])

        self.assertNotIn("files", upload_kwargs)
        self.assertNotIsInstance(upload_kwargs["data"], bytes)
        content_type = str(
            headers.get("Content-Type", headers.get("content-type", "")),
        )
        self.assertEqual(content_type, "application/octet-stream")
        self.assertEqual(int(headers["Content-Length"]), len(body))
        self.assertEqual(headers["X-Hub-Media-Role"], "processed")
        envelope = HubMediaEnvelopeMetadata.model_validate_json(
            headers["X-Hub-Media-Envelope"],
        )
        self.assertEqual(envelope.transfer_key, self.job.transfer_key)
        self.assertNotIn(hub_report_pdf_bytes("processed"), body)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_verified_digest_does_not_authorize_attachments(self, post_mock: MagicMock):
        import pymupdf

        with pymupdf.open(
            stream=hub_report_pdf_bytes("processed"), filetype="pdf"
        ) as doc:
            doc.embfile_add("synthetic-secret", b"unreviewed")
            self.report.processed_file.save("attached.pdf", ContentFile(doc.tobytes()))
        update_media_state(self.report_state, changes={"processed_file_sha256": ""})
        verify_hub_report_artifact(self.report)
        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="test-node-secret",
        )
        self.assertIn("privacy inspection", result.last_error)
        self.assertNotIn("synthetic-secret", result.last_error)
        post_mock.assert_not_called()

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_large_report_logs_safe_dimensions_and_streams_bounded_media_chunks(
        self,
        post_mock: MagicMock,
    ) -> None:
        # Arrange
        large_anonymized_text = ("Anonymized clinical text. " * 100_000).strip()
        large_processed_pdf = hub_report_pdf_bytes(
            "large processed report", large_image=True
        )
        self.assertGreaterEqual(len(large_processed_pdf), 3 * 1024 * 1024)
        self.report.anonymized_text = large_anonymized_text
        self.report.processed_file.save(
            "large-report-processed.pdf",
            ContentFile(large_processed_pdf),
            save=False,
        )
        self.report.save(update_fields=["anonymized_text", "processed_file"])
        update_media_state(self.report_state, changes={"processed_file_sha256": ""})
        verify_hub_report_artifact(self.report)

        register_response = MagicMock()
        register_response.json.return_value = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        register_response.raise_for_status.return_value = None
        upload_response = MagicMock()
        captured_registration: dict[str, object] = {}
        captured_upload_chunks: list[bytes] = []

        def _post_side_effect(*args: object, **kwargs: object) -> MagicMock:
            del args
            if "json" in kwargs:
                captured_registration.update(cast(dict[str, object], kwargs["json"]))
                return register_response
            upload_stream = cast(CiphertextUploadStream, kwargs["data"])
            captured_upload_chunks.extend(list(upload_stream))
            upload_response.json.return_value = self._applied_payload(upload_stream)
            upload_response.raise_for_status.return_value = None
            return upload_response

        post_mock.side_effect = _post_side_effect

        # Act
        with self.assertLogs("lx_annotate.hub_export.audit", level="INFO") as logs:
            result = run_outbound_transfer_job(
                outbound_job_id=str(self.job.id),
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        # Assert
        self.assertEqual(
            result.local_status,
            OutboundHubTransferJob.LocalStatus.COMPLETED,
        )
        resource_rows = cast(dict[str, object], captured_registration["resource_rows"])
        raw_pdf_file = cast(dict[str, object], resource_rows["raw_pdf_file"])
        self.assertEqual(raw_pdf_file["anonymized_text"], large_anonymized_text)
        self.assertGreaterEqual(len(captured_upload_chunks), 4)
        self.assertLessEqual(max(map(len, captured_upload_chunks)), 1024 * 1024)

        events = [json.loads(record.getMessage()) for record in logs.records]
        register_event = next(
            event for event in events if event["event"] == "hub_export.register_started"
        )
        upload_event = next(
            event for event in events if event["event"] == "hub_export.upload_started"
        )
        self.assertEqual(
            register_event["registration_anonymized_text_characters"],
            len(large_anonymized_text),
        )
        self.assertEqual(
            register_event["registration_collection_counts"], {"reports": 0}
        )
        self.assertEqual(register_event["request_timeout_seconds"], 21600)
        self.assertEqual(upload_event["plaintext_bytes"], len(large_processed_pdf))
        self.assertEqual(upload_event["upload_chunk_bytes"], 1024 * 1024)
        self.assertNotIn(large_anonymized_text, "\n".join(logs.output))

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_is_noop_for_completed_job(
        self,
        post_mock: MagicMock,
    ):
        self.job.local_status = OutboundHubTransferJob.LocalStatus.COMPLETED
        self.job.save(update_fields=["local_status", "updated_at"])

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(
            result.local_status,
            OutboundHubTransferJob.LocalStatus.COMPLETED,
        )
        post_mock.assert_not_called()

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_duplicate_delivery_does_not_enter_active_transfer(
        self, post_mock: MagicMock
    ) -> None:
        with outbound_job_execution(str(self.job.pk)) as acquired:
            self.assertTrue(acquired)
            result = run_outbound_transfer_job(
                outbound_job_id=str(self.job.pk),
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )
        self.assertEqual(result.local_status, self.job.local_status)
        post_mock.assert_not_called()

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_rejects_canonical_replay_conflict_on_409(
        self,
        post_mock: MagicMock,
    ):
        conflict_response = MagicMock()
        conflict_response.status_code = 409
        post_mock.return_value = conflict_response

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(result.retry_count, 0)
        self.assertEqual(
            result.failure_class,
            OutboundHubTransferJob.FailureClass.INTEGRITY_INCONSISTENCY,
        )
        self.assertIn("canonical replay conflict", result.last_error)
        self.assertEqual(post_mock.call_count, 1)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_records_authorization_denial_without_retry(
        self,
        post_mock: MagicMock,
    ) -> None:
        denied_response = MagicMock()
        denied_response.status_code = 403
        post_mock.return_value = denied_response

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(
            result.failure_class,
            OutboundHubTransferJob.FailureClass.AUTHORIZATION_DENIAL,
        )
        self.assertEqual(result.retry_count, 0)
        self.assertEqual(post_mock.call_count, 1)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_records_http_400_as_configuration_rejection(
        self,
        post_mock: MagicMock,
    ) -> None:
        rejected_response = MagicMock()
        rejected_response.status_code = 400
        post_mock.return_value = rejected_response

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(
            result.failure_class,
            OutboundHubTransferJob.FailureClass.CONFIGURATION_REJECTION,
        )
        self.assertEqual(result.retry_count, 0)
        self.assertIn("HTTP 400", result.last_error)
        self.assertEqual(post_mock.call_count, 1)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_media_rejection_records_safe_remote_context(
        self,
        post_mock: MagicMock,
    ) -> None:
        register_response = MagicMock()
        register_response.status_code = 201
        register_response.json.return_value = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        register_response.raise_for_status.return_value = None

        rejected_payload = {
            "detail": "sensitive receiver detail",
            "error_fields": ["envelope"],
            "rejection_code": "recipient_key_unavailable",
            "rejection_phase": "recipient_key_unwrap",
        }
        rejected_response = MagicMock()
        rejected_response.status_code = 400
        rejected_response.content = json.dumps(rejected_payload).encode("utf-8")
        rejected_response.json.return_value = rejected_payload
        post_mock.side_effect = [register_response, rejected_response]

        with self.assertLogs("lx_annotate.hub_export.audit", level="INFO") as logs:
            result = run_outbound_transfer_job(
                outbound_job_id=str(self.job.id),
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(
            result.failure_class,
            OutboundHubTransferJob.FailureClass.CONFIGURATION_REJECTION,
        )
        self.assertIn("HTTP 400", result.last_error)
        self.assertIn("code=recipient_key_unavailable", result.last_error)
        self.assertIn("phase=recipient_key_unwrap", result.last_error)
        self.assertNotIn("sensitive receiver detail", result.last_error)
        event = json.loads(logs.records[-1].getMessage())
        self.assertEqual(event["event"], "hub_export.failed")
        self.assertEqual(event["remote_http_status"], 400)
        self.assertEqual(event["rejection_code"], "recipient_key_unavailable")
        self.assertEqual(event["rejection_phase"], "recipient_key_unwrap")
        self.assertEqual(event["rejection_error_fields"], ["envelope"])
        self.assertNotIn("sensitive receiver detail", logs.output[-1])
        self.assertEqual(post_mock.call_count, 2)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_marks_failure_on_network_error(
        self,
        post_mock: MagicMock,
    ):
        post_mock.side_effect = requests.RequestException("connection dropped")

        with self.assertLogs("lx_annotate.hub_export.audit", level="INFO") as logs:
            result = run_outbound_transfer_job(
                outbound_job_id=str(self.job.id),
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(result.retry_count, 1)
        self.assertIn("registration failed", result.last_error)
        event = json.loads(logs.records[-1].getMessage())
        self.assertEqual(event["failure_class"], "transient_retry")
        self.assertEqual(event["attempt_number"], 1)

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_rejects_mismatched_acknowledgement(
        self,
        post_mock: MagicMock,
    ) -> None:
        response = MagicMock()
        acknowledgement = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        acknowledgement["processed_media_hash"] = "0" * 64
        response.json.return_value = acknowledgement
        response.raise_for_status.return_value = None
        post_mock.return_value = response

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(result.retry_count, 0)
        self.assertIn("acknowledgement inconsistent", result.last_error)
        self.assertIn("processed_media_hash", result.last_error)
        post_mock.assert_called_once()

    @patch("lx_annotate.hub.hub_export_envelope.iter_field_file_bytes")
    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_records_unreadable_processed_media(
        self,
        post_mock: MagicMock,
        iter_field_file_bytes_mock: MagicMock,
    ) -> None:
        self._assert_unreadable_processed_media(
            post_mock,
            iter_field_file_bytes_mock,
            OSError("protected media unavailable"),
        )

    @patch("lx_annotate.hub.hub_export_envelope.iter_field_file_bytes")
    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_wrong_key_during_streaming_is_recorded_without_retry(
        self,
        post_mock: MagicMock,
        iter_field_file_bytes_mock: MagicMock,
    ) -> None:
        self._assert_unreadable_processed_media(
            post_mock, iter_field_file_bytes_mock, InvalidTag()
        )

    def _assert_unreadable_processed_media(
        self,
        post_mock: MagicMock,
        iter_field_file_bytes_mock: MagicMock,
        error: Exception,
    ) -> None:
        register_response = MagicMock()
        register_response.json.return_value = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        register_response.raise_for_status.return_value = None
        post_mock.return_value = register_response
        iter_field_file_bytes_mock.side_effect = error

        with self.assertLogs("lx_annotate.hub_export.audit", level="INFO") as logs:
            result = run_outbound_transfer_job(
                outbound_job_id=str(self.job.id),
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(result.retry_count, 0)
        self.assertIn("processed media rejected", result.last_error)
        event = json.loads(logs.records[-1].getMessage())
        self.assertEqual(event["failure_class"], "configuration_rejection")
        post_mock.assert_called_once()

    @patch(
        "lx_annotate.hub.hub_export_payloads.iter_field_file_bytes",
        side_effect=InvalidTag(),
    )
    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_wrong_key_during_payload_hashing_blocks_registration(
        self,
        post_mock: MagicMock,
        hash_mock: MagicMock,
    ) -> None:
        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )
        assert result.local_status == OutboundHubTransferJob.LocalStatus.FAILED
        assert result.retry_count == 0
        assert "payload rejected" in result.last_error
        hash_mock.assert_called_once()
        post_mock.assert_not_called()

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_run_outbound_transfer_job_encrypts_without_localizing_plaintext(
        self,
        post_mock: MagicMock,
    ) -> None:
        register_response = MagicMock()
        register_response.json.return_value = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        register_response.raise_for_status.return_value = None

        upload_response = MagicMock()
        upload_response.json.side_effect = lambda: self._applied_payload(
            post_mock.call_args.kwargs["data"],
        )
        upload_response.raise_for_status.return_value = None
        post_mock.side_effect = [register_response, upload_response]

        result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(
            result.local_status,
            OutboundHubTransferJob.LocalStatus.COMPLETED,
        )
        upload_stream = post_mock.call_args.kwargs["data"]
        self.assertIsInstance(upload_stream, CiphertextUploadStream)
        self.assertEqual(upload_stream.content_type, "application/octet-stream")
        self.assertFalse(upload_stream.media_path.exists())

    @patch("lx_annotate.hub.hub_export_worker.requests.post")
    def test_applied_registration_validates_receipt_and_cleans_lost_ack_envelope(
        self,
        post_mock: MagicMock,
    ) -> None:
        register_response = MagicMock()
        register_response.json.return_value = self._remote_status(
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        register_response.raise_for_status.return_value = None
        applied_payload: dict[str, object] = {}

        def first_attempt(*args: object, **kwargs: object) -> MagicMock:
            del args
            upload_stream = kwargs.get("data")
            if isinstance(upload_stream, CiphertextUploadStream):
                applied_payload.update(self._applied_payload(upload_stream))
                raise requests.ConnectionError("lost applied acknowledgement")
            return register_response

        post_mock.side_effect = first_attempt
        first_result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )
        envelope_directory = Path(self.envelope_tempdir.name) / "envelopes"
        self.assertEqual(
            first_result.local_status,
            OutboundHubTransferJob.LocalStatus.FAILED,
        )
        self.assertEqual(len(list(envelope_directory.glob("*.envelope/*"))), 2)

        applied_response = MagicMock()
        applied_response.json.return_value = applied_payload
        applied_response.raise_for_status.return_value = None
        post_mock.side_effect = None
        post_mock.return_value = applied_response
        second_result = run_outbound_transfer_job(
            outbound_job_id=str(self.job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(
            second_result.local_status,
            OutboundHubTransferJob.LocalStatus.COMPLETED,
        )
        self.assertEqual(list(envelope_directory.glob("*")), [])


@pytest.mark.parametrize("status_code", [400, 409, 422, 500])
def test_http_failures_preserve_only_safe_rejection_metadata(status_code: int) -> None:
    from lx_annotate.hub.hub_export_worker import _raise_for_hub_response

    response = requests.Response()
    response.status_code = status_code
    response._content = json.dumps(
        {
            "rejection_code": "media_integrity_conflict",
            "rejection_phase": "media_attach",
            "error_fields": ["processed_media_hash", "not a safe token"],
            "detail": "private payload must not enter the error",
        }
    ).encode()
    with pytest.raises(requests.RequestException) as caught:
        _raise_for_hub_response(response)
    message = str(caught.value)
    assert f"HTTP {status_code}" in message
    assert "code=media_integrity_conflict" in message
    assert "phase=media_attach" in message
    assert "fields=processed_media_hash" in message
    assert "private payload" not in message
    assert "not a safe token" not in message
