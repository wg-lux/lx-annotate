from __future__ import annotations

from datetime import timedelta
from unittest.mock import MagicMock, patch

import pytest
import requests
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from django.utils import timezone
from endoreg_db.exceptions import MediaOperationDeferred
from endoreg_db.models import Center, NetworkNode, RawPdfFile

from lx_annotate.hub.hub_export_reconciliation import (
    _is_stale,
    _redispatch_outbound_job,
    is_retryable_outbound_failure,
    reconcile_outbound_transfer_job,
    recover_stale_outbound_transfer_jobs,
)
from lx_annotate.models import OutboundHubTransferJob
from tests.hub_payload_helpers import (
    hub_report_pdf_bytes,
    hub_transfer_status_payload,
    verify_hub_report_artifact,
)
from tests.media_state_helpers import create_report_state

pytestmark = pytest.mark.usefixtures("master_key")


@override_settings(LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=False)
class HubExportReconciliationTests(TestCase):
    def test_explicit_failure_category_owns_retry_admission(self) -> None:
        for failure_class, message, expected in (
            ("transient_retry", "localized network failure", True),
            (
                "authorization_denial",
                "Hub transfer registration failed: timeout",
                False,
            ),
            (
                "integrity_inconsistency",
                "Hub transfer media upload failed: timeout",
                False,
            ),
            (
                "configuration_rejection",
                "Hub transfer registration failed: timeout",
                False,
            ),
            ("", "Hub transfer registration failed: timeout", True),
        ):
            with self.subTest(failure_class=failure_class):
                job = OutboundHubTransferJob(
                    failure_class=failure_class, last_error=message
                )
                self.assertEqual(is_retryable_outbound_failure(job), expected)

    def test_newly_requeued_job_is_not_stale_due_to_previous_attempt(self) -> None:
        job = OutboundHubTransferJob(
            local_status="queued",
            queued_at=timezone.now(),
            last_attempt_at=timezone.now() - timedelta(days=1),
        )
        self.assertFalse(_is_stale(job))

    def setUp(self) -> None:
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
        self.report_state = create_report_state(
            anonymized=True,
            sensitive_meta_processed=True,
            processing_started=True,
            anonymization_validated=True,
        )
        self.report = RawPdfFile.objects.create(
            center=self.center,
            state=self.report_state,
            pdf_hash="report-hash-1",
            file=ContentFile(hub_report_pdf_bytes("raw"), name="report-1.pdf"),
            processed_file=ContentFile(
                hub_report_pdf_bytes("processed"),
                name="report-1-processed.pdf",
            ),
        )
        verify_hub_report_artifact(self.report)

    @patch("lx_annotate.hub.hub_export_reconciliation.resolve_outbound_node_secret")
    def test_reconcile_configuration_failure_is_persisted(self, secret_mock) -> None:
        secret_mock.side_effect = ValueError("Outbound secret file is unavailable")
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="configuration-failure",
            local_status=OutboundHubTransferJob.LocalStatus.UPLOADING,
        )
        result = reconcile_outbound_transfer_job(
            outbound_job_id=str(job.pk),
            source_node_key=self.site_node.node_key,
        )
        result.refresh_from_db()
        self.assertEqual(result.local_status, job.LocalStatus.FAILED)
        self.assertEqual(result.failure_class, job.FailureClass.CONFIGURATION_REJECTION)
        self.assertIn("Outbound secret file is unavailable", result.last_error)
        self.assertEqual(result.retry_count, 0)

    @patch("lx_annotate.hub.hub_export_worker.requests.get")
    def test_nonstale_network_failure_does_not_change_transfer_outcome(
        self, get_mock
    ) -> None:
        get_mock.side_effect = requests.ConnectionError("Temporary connection loss")
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="nonstale-network-failure",
            local_status=OutboundHubTransferJob.LocalStatus.UPLOADING,
            last_attempt_at=timezone.now(),
        )
        original = OutboundHubTransferJob.objects.filter(pk=job.pk).values().get()
        reconcile_outbound_transfer_job(
            outbound_job_id=str(job.pk),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )
        self.assertEqual(
            OutboundHubTransferJob.objects.filter(pk=job.pk).values().get(),
            original,
        )

    @patch("lx_annotate.hub.hub_export_worker.requests.get")
    def test_reconcile_outbound_transfer_job_applies_remote_status(
        self,
        get_mock: MagicMock,
    ) -> None:
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__report-hash-1__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.REGISTERING,
        )
        response = MagicMock()
        response.json.return_value = hub_transfer_status_payload(
            job=job,
            source_node_key=self.site_node.node_key,
            remote_transfer_id="remote-transfer-1",
            transfer_status="awaiting_media",
            processing_decision="wait_for_missing_media",
        )
        response.raise_for_status.return_value = None
        get_mock.return_value = response

        result = reconcile_outbound_transfer_job(
            outbound_job_id=str(job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(
            result.local_status, OutboundHubTransferJob.LocalStatus.AWAITING_MEDIA
        )
        self.assertEqual(result.remote_transfer_status, "awaiting_media")

    @patch("lx_annotate.hub.hub_export_worker.requests.get")
    def test_reconcile_records_authorization_denial_without_retry(
        self,
        get_mock: MagicMock,
    ) -> None:
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__authorization-denied__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.UPLOADING,
        )
        response = MagicMock(status_code=403)
        get_mock.return_value = response

        result = reconcile_outbound_transfer_job(
            outbound_job_id=str(job.id),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        self.assertEqual(result.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertEqual(
            result.failure_class,
            OutboundHubTransferJob.FailureClass.AUTHORIZATION_DENIAL,
        )
        self.assertEqual(result.retry_count, 0)
        response.json.assert_not_called()

    @override_settings(LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS=60)
    @patch("lx_annotate.tasks.run_outbound_hub_transfer_job_task.delay")
    @patch("lx_annotate.hub.hub_export_worker.requests.get")
    def test_recover_stale_inflight_job_redispatches_after_status_check_failure(
        self,
        get_mock: MagicMock,
        delay_mock: MagicMock,
    ) -> None:
        get_mock.side_effect = requests.RequestException("status timeout")
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__report-hash-1__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.UPLOADING,
            last_attempt_at=timezone.now() - timedelta(minutes=5),
        )

        with getattr(self, "captureOnCommitCallbacks")(execute=True):
            summary = recover_stale_outbound_transfer_jobs(
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        job.refresh_from_db()
        self.assertEqual(summary["failed"], 0)
        self.assertEqual(summary["redispatched"], 1)
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.QUEUED)
        self.assertIn("stale in-flight job", job.last_error)
        delay_mock.assert_called_once_with(str(job.pk), self.site_node.node_key)

    @override_settings(LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS=60)
    @patch("lx_annotate.tasks.run_outbound_hub_transfer_job_task.delay")
    def test_recover_redispatches_lost_queued_job(
        self,
        delay_mock: MagicMock,
    ) -> None:
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__queued-lost__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.QUEUED,
            queued_at=timezone.now() - timedelta(minutes=5),
        )

        with getattr(self, "captureOnCommitCallbacks")(execute=True):
            summary = recover_stale_outbound_transfer_jobs(
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        job.refresh_from_db()
        self.assertEqual(summary["redispatched"], 1)
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.QUEUED)
        assert job.queued_at is not None
        self.assertGreater(job.queued_at, timezone.now() - timedelta(minutes=1))
        delay_mock.assert_called_once_with(str(job.pk), self.site_node.node_key)

    @override_settings(
        LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS=60,
        LX_ANNOTATE_HUB_EXPORT_MAX_RETRIES=2,
    )
    @patch("lx_annotate.tasks.run_outbound_hub_transfer_job_task.delay")
    def test_recover_only_redispatches_failed_jobs_below_retry_limit(
        self,
        delay_mock: MagicMock,
    ) -> None:
        retryable = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__failed-retryable__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.FAILED,
            retry_count=1,
            last_error="Hub transfer registration failed: timeout",
            last_attempt_at=timezone.now() - timedelta(minutes=5),
        )
        exhausted_report = RawPdfFile.objects.create(
            center=self.center,
            state=create_report_state(
                anonymized=True,
                sensitive_meta_processed=True,
                processing_started=True,
                anonymization_validated=True,
            ),
            pdf_hash="report-hash-exhausted",
            file=ContentFile(hub_report_pdf_bytes("raw2"), name="raw2.pdf"),
            processed_file=ContentFile(
                hub_report_pdf_bytes("processed2"), name="processed2.pdf"
            ),
        )
        exhausted = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=exhausted_report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__failed-exhausted__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.FAILED,
            retry_count=2,
            last_error="Hub transfer media upload failed: timeout",
            last_attempt_at=timezone.now() - timedelta(minutes=5),
        )

        with getattr(self, "captureOnCommitCallbacks")(execute=True):
            summary = recover_stale_outbound_transfer_jobs(
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        # A second reconciler still holds the failure observed before this retry.
        with self.captureOnCommitCallbacks(execute=True):
            self.assertFalse(
                _redispatch_outbound_job(
                    retryable,
                    source_node_key=self.site_node.node_key,
                    require_stale=False,
                )
            )
        retryable.refresh_from_db()
        exhausted.refresh_from_db()
        self.assertEqual(summary["redispatched"], 1)
        self.assertEqual(
            retryable.local_status, OutboundHubTransferJob.LocalStatus.QUEUED
        )
        self.assertEqual(
            exhausted.local_status, OutboundHubTransferJob.LocalStatus.FAILED
        )
        delay_mock.assert_called_once_with(str(retryable.pk), self.site_node.node_key)

    @patch(
        "lx_annotate.hub.hub_export_reconciliation.resolve_hub_export_envelope_config"
    )
    @patch("lx_annotate.hub.hub_export_reconciliation._prepare_media_envelope")
    @patch("lx_annotate.hub.hub_export_reconciliation.fetch_remote_transfer_status")
    def test_locked_media_defers_applied_receipt_without_state_change(
        self, status_mock: MagicMock, prepare_mock: MagicMock, _config: MagicMock
    ) -> None:
        status_mock.return_value = {"transfer_status": "applied"}
        prepare_mock.side_effect = MediaOperationDeferred("Exclusive writer is active")
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__report-hash-1__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.UPLOADING,
        )

        reconcile_outbound_transfer_job(
            outbound_job_id=str(job.pk),
            source_node_key=self.site_node.node_key,
            source_secret="super-secret",
        )

        job.refresh_from_db()
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.UPLOADING)
        self.assertEqual(job.failure_class, "")
        self.assertEqual(job.retry_count, 0)

        prepare_mock.side_effect = None
        with patch(
            "lx_annotate.hub.hub_export_reconciliation.validate_envelope_receipt",
            side_effect=MediaOperationDeferred("Receipt verification deferred"),
        ):
            reconcile_outbound_transfer_job(
                outbound_job_id=str(job.pk),
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )
        prepare_mock.return_value.cleanup.assert_called_once_with()
        job.refresh_from_db()
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.UPLOADING)

    @override_settings(LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS=60)
    @patch("lx_annotate.hub.hub_export_reconciliation._redispatch_outbound_job")
    def test_recovery_continues_after_one_job_errors_and_reports_it(
        self, redispatch_mock: MagicMock
    ) -> None:
        for suffix in ("first", "second"):
            report = RawPdfFile.objects.create(
                center=self.center,
                state=create_report_state(
                    anonymized=True,
                    sensitive_meta_processed=True,
                    processing_started=True,
                    anonymization_validated=True,
                ),
                pdf_hash=f"report-hash-{suffix}",
                file=ContentFile(hub_report_pdf_bytes(suffix), name=f"{suffix}.pdf"),
                processed_file=ContentFile(
                    hub_report_pdf_bytes(f"{suffix}-processed"),
                    name=f"{suffix}-processed.pdf",
                ),
            )
            OutboundHubTransferJob.objects.create(
                resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
                raw_pdf_file=report,
                source_center=self.center,
                target_node=self.hub_node,
                transfer_key=f"site-node__report__{suffix}__processed_v1",
                local_status=OutboundHubTransferJob.LocalStatus.QUEUED,
                queued_at=timezone.now() - timedelta(minutes=5),
            )
        redispatch_mock.side_effect = [RuntimeError("broken job"), True]

        with self.assertRaisesRegex(RuntimeError, r"could not process 1 job\(s\)"):
            recover_stale_outbound_transfer_jobs(
                source_node_key=self.site_node.node_key,
                source_secret="super-secret",
            )

        self.assertEqual(redispatch_mock.call_count, 2)
