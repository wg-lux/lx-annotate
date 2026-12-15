from __future__ import annotations

import pytest
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from endoreg_db.models import Center, NetworkNode, RawPdfFile
from endoreg_db.services.media.state import update_media_state

from lx_annotate.hub.hub_export_jobs import build_hub_export_overview
from lx_annotate.models import OutboundHubTransferJob
from tests.hub_payload_helpers import hub_report_pdf_bytes, verify_hub_report_artifact
from tests.media_state_helpers import create_report_state

pytestmark = pytest.mark.usefixtures("master_key")


class HubExportPostProcessingTests(TestCase):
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
            anonymized=False,
            sensitive_meta_processed=False,
            processing_started=False,
        )
        self.report = RawPdfFile.objects.create(
            center=self.center,
            state=self.report_state,
            pdf_hash="report-hash-pp-1",
            file=ContentFile(hub_report_pdf_bytes("raw"), name="report-pp-1.pdf"),
            processed_file=ContentFile(
                hub_report_pdf_bytes("processed"),
                name="report-pp-1-processed.pdf",
            ),
        )
        verify_hub_report_artifact(self.report)

    def test_overview_reflects_eligibility_after_state_transition(self):
        before = build_hub_export_overview(target_node=self.hub_node)
        self.assertFalse(before["items"][0]["eligible"])

        update_media_state(
            self.report_state,
            changes={
                "anonymized": True,
                "sensitive_meta_processed": True,
                "anonymization_validated": True,
                "processing_started": True,
            },
        )

        after = build_hub_export_overview(target_node=self.hub_node)
        self.assertTrue(after["items"][0]["eligible"])

    @override_settings(LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE=True)
    def test_marked_job_is_auto_queued_when_resource_becomes_eligible(self):
        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__report-hash-pp-1__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.MARKED,
        )

        update_media_state(
            self.report_state,
            changes={
                "anonymized": True,
                "sensitive_meta_processed": True,
                "anonymization_validated": True,
                "processing_started": True,
            },
        )

        job.refresh_from_db()
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.QUEUED)
        self.assertIsNotNone(job.queued_at)

    def test_inflight_job_fails_when_resource_becomes_ineligible(self):
        update_media_state(
            self.report_state,
            changes={
                "anonymized": True,
                "sensitive_meta_processed": True,
                "anonymization_validated": True,
                "processing_started": True,
            },
        )

        job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.REPORT,
            raw_pdf_file=self.report,
            source_center=self.center,
            target_node=self.hub_node,
            transfer_key="site-node__report__report-hash-pp-1__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.UPLOADING,
        )

        update_media_state(
            self.report_state,
            changes={
                "anonymized": False,
                "sensitive_meta_processed": False,
                "anonymization_validated": False,
                "processing_started": True,
            },
        )

        job.refresh_from_db()
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.FAILED)
        self.assertIn("not currently eligible", job.last_error)
