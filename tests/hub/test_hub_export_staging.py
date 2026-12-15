# pyright: reportAttributeAccessIssue=false
from __future__ import annotations

import hashlib
from typing import Any, cast
from unittest.mock import patch

import pytest
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from django.utils import timezone
from endoreg_db.models import (
    Center,
    NetworkNode,
    PortalUserInfo,
    VideoFile,
    VideoState,
)
from endoreg_db.services.media.export_ready import (
    VideoReadyForExportCommitted,
    video_ready_for_export_committed,
)
from endoreg_db.services.media.state import update_media_state

from lx_annotate.hub.hub_export_staging import (
    HubExportStagingOutcome,
    stage_ready_video_for_hub_transfer,
)
from lx_annotate.models import OutboundHubTransferJob
from tests.media_state_helpers import create_video_state

pytestmark = pytest.mark.usefixtures("master_key")
User = cast(Any, get_user_model())


class HubExportStagingTests(TestCase):
    def setUp(self) -> None:
        self.center = Center.objects.create(name="Site", center_key="site-center")
        self.approver = User.objects.create_user(username="validating-operator")
        PortalUserInfo.objects.get_or_create(user=self.approver)[0].centers.add(
            self.center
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
        processed_content = b"approved-anonymized-video"
        self.digest = hashlib.sha256(processed_content).hexdigest()
        state = create_video_state(
            anonymized=True,
            sensitive_meta_processed=True,
            processing_started=True,
            anonymization_validated=True,
            outside_segments_removed=True,
            segment_annotations_created=True,
            segment_annotations_validated=True,
            ready_for_export=True,
            ready_for_export_at=timezone.now(),
            ready_for_export_by=self.approver.username,
            processed_file_sha256=self.digest,
        )
        self.video = VideoFile.objects.create(
            center=self.center,
            state=state,
            raw_video_hash="approved-video-hash",
            processed_video_hash=self.digest,
            processed_file=ContentFile(processed_content, name="approved.mp4"),
        )

    def _stage(self, **overrides: Any) -> HubExportStagingOutcome:
        arguments: dict[str, Any] = {
            "video_id": int(self.video.pk),
            "processed_file_sha256": self.digest,
            "approved_by_user_id": int(self.approver.pk),
        }
        arguments.update(overrides)
        return stage_ready_video_for_hub_transfer(**arguments)

    @override_settings(
        LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE=False,
        LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY="eligible_after_verified_apply",
    )
    def test_marks_approved_video_attributed_to_approver_without_queueing(
        self,
    ) -> None:
        self.assertIs(self._stage(), HubExportStagingOutcome.STAGED)

        job = OutboundHubTransferJob.objects.get(video_file=self.video)
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.MARKED)
        self.assertEqual(job.marked_by, self.approver)
        self.assertEqual(job.target_node, self.hub_node)
        self.assertEqual(
            job.local_cleanup_policy,
            OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY,
        )

    @override_settings(LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE=True)
    @patch("lx_annotate.tasks.run_outbound_hub_transfer_job_task.delay")
    def test_auto_queue_setting_queues_staged_video(self, delay_mock) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            self.assertIs(self._stage(), HubExportStagingOutcome.STAGED)

        job = OutboundHubTransferJob.objects.get(video_file=self.video)
        self.assertEqual(job.local_status, OutboundHubTransferJob.LocalStatus.QUEUED)
        delay_mock.assert_called_once_with(str(job.pk), self.site_node.node_key)

    @override_settings(LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE=False)
    def test_repeated_approval_is_idempotent(self) -> None:
        self.assertIs(self._stage(), HubExportStagingOutcome.STAGED)
        self.assertIs(self._stage(), HubExportStagingOutcome.STAGED)
        self.assertEqual(
            OutboundHubTransferJob.objects.filter(video_file=self.video).count(), 1
        )

    def test_superseded_generation_is_not_staged(self) -> None:
        outcome = self._stage(processed_file_sha256="0" * 64)

        self.assertIs(outcome, HubExportStagingOutcome.APPROVAL_SUPERSEDED)
        self.assertFalse(
            OutboundHubTransferJob.objects.filter(video_file=self.video).exists()
        )

    def test_cleared_readiness_is_not_staged(self) -> None:
        state = cast(VideoState, self.video.state)
        update_media_state(state, changes={"ready_for_export": False})

        self.assertIs(self._stage(), HubExportStagingOutcome.NOT_ELIGIBLE)
        self.assertFalse(OutboundHubTransferJob.objects.exists())

    def test_inactive_approver_is_not_used_for_attribution(self) -> None:
        User.objects.filter(pk=self.approver.pk).update(is_active=False)

        self.assertIs(self._stage(), HubExportStagingOutcome.APPROVER_UNAVAILABLE)
        self.assertFalse(OutboundHubTransferJob.objects.exists())

    def test_missing_hub_target_skips_staging(self) -> None:
        NetworkNode.objects.filter(pk=self.hub_node.pk).update(is_active=False)

        self.assertIs(self._stage(), HubExportStagingOutcome.SENDER_NOT_CONFIGURED)
        self.assertFalse(OutboundHubTransferJob.objects.exists())

    def test_missing_site_node_skips_staging(self) -> None:
        NetworkNode.objects.filter(pk=self.site_node.pk).update(is_active=False)

        self.assertIs(self._stage(), HubExportStagingOutcome.NOT_ELIGIBLE)
        self.assertFalse(OutboundHubTransferJob.objects.exists())

    def test_approver_outside_video_center_is_not_eligible(self) -> None:
        other_center = Center.objects.create(name="Other", center_key="other")
        info = PortalUserInfo.objects.get(user=self.approver)
        info.centers.set([other_center])

        self.assertIs(self._stage(), HubExportStagingOutcome.NOT_ELIGIBLE)
        self.assertFalse(OutboundHubTransferJob.objects.exists())

    @patch("lx_annotate.tasks.stage_ready_video_for_hub_transfer_task.delay")
    def test_committed_signal_dispatches_staging_task(self, delay_mock) -> None:
        video_ready_for_export_committed.send(
            sender=VideoFile,
            event=VideoReadyForExportCommitted(
                video_id=int(self.video.pk),
                center_key="site-center",
                processed_file_sha256=self.digest,
                approved_by_user_id=int(self.approver.pk),
            ),
        )

        delay_mock.assert_called_once_with(
            int(self.video.pk), self.digest, int(self.approver.pk)
        )

    @patch("lx_annotate.tasks.stage_ready_video_for_hub_transfer_task.delay")
    def test_signal_without_persisted_approver_is_not_dispatched(
        self, delay_mock
    ) -> None:
        video_ready_for_export_committed.send(
            sender=VideoFile,
            event=VideoReadyForExportCommitted(
                video_id=int(self.video.pk),
                center_key="site-center",
                processed_file_sha256=self.digest,
                approved_by_user_id=None,
            ),
        )

        delay_mock.assert_not_called()
