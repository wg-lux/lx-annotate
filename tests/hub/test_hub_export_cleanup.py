from __future__ import annotations

import hashlib
from datetime import timedelta
from unittest.mock import patch

import pytest
import requests
from django.contrib.auth.models import Group, User
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from django.utils import timezone
from endoreg_db.models import Center, NetworkNode, PortalUserInfo, VideoFile
from endoreg_db.models.media.operation_lease import MediaOperationLease
from endoreg_db.models.media.video.hls_artifact import VideoHlsArtifact
from endoreg_db.utils.file_operations import atomic_write_file, safe_delete_field_file
from endoreg_db.utils.paths import get_runtime_paths
from lx_dtypes.models.contracts.hub_media_envelope import HubMediaEnvelopeReceipt

from lx_annotate.hub.hub_export_cleanup import (
    HubExportCleanupBlocked,
    HubExportCleanupForbiddenOnHub,
    cleanup_verified_local_processed_video,
    configured_local_cleanup_policy,
    reap_verified_local_processed_videos,
)
from lx_annotate.models import OutboundHubTransferJob
from lx_annotate.tasks import reap_verified_local_processed_videos_task
from tests.media_state_helpers import create_video_state

pytestmark = pytest.mark.usefixtures("master_key")


class HubExportCleanupTests(TestCase):
    def setUp(self) -> None:
        self.center = Center.objects.create(name="Site", center_key="site-center")
        self.source = NetworkNode.objects.create(
            display_name="Site",
            node_key="site-node",
            role=NetworkNode.Role.SITE_NODE,
            owning_center=self.center,
        )
        self.hub = NetworkNode.objects.create(
            display_name="Hub",
            node_key="hub-node",
            role=NetworkNode.Role.CENTRAL_HUB,
            base_url="https://hub.example/",
            owning_center=self.center,
        )
        payload = b"anonymized-processed-video"
        digest = hashlib.sha256(payload).hexdigest()
        state = create_video_state(
            processing_started=True,
            sensitive_meta_processed=True,
            anonymized=True,
            anonymization_validated=True,
            processed_file_sha256=digest,
        )
        self.video = VideoFile.objects.create(
            center=self.center,
            state=state,
            raw_video_hash="video-resource-hash",
            processed_video_hash=digest,
            processed_file=ContentFile(payload, name="cleanup-processed.mp4"),
        )
        self.job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.VIDEO,
            video_file=self.video,
            source_center=self.center,
            target_node=self.hub,
            transfer_key="site-node__video__video-resource-hash__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.COMPLETED,
            remote_transfer_id="remote-transfer-id",
            remote_transfer_status="applied",
            local_cleanup_policy=(
                OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY
            ),
            local_cleanup_status=OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
            local_cleanup_eligible_at=timezone.now(),
            completed_at=timezone.now(),
            envelope_receipt=HubMediaEnvelopeReceipt(
                transfer_key="site-node__video__video-resource-hash__processed_v1",
                source_node_key="site-node",
                source_center_key="site-center",
                target_node_key="hub-node",
                resource_kind="video",
                resource_hash="video-resource-hash",
                processed_media_hash=digest,
                plaintext_sha256=digest,
                plaintext_size=len(payload),
                recipient_key_id="a" * 64,
                ciphertext_sha256="b" * 64,
                ciphertext_size=len(payload),
                envelope_fingerprint_sha256="c" * 64,
                receiver_transfer_id="remote-transfer-id",
                processing_decision="skip_processing_preserved_state",
            ).model_dump(mode="json"),
        )
        fetch_patch = patch(
            "lx_annotate.hub.hub_export_worker.fetch_remote_transfer_status",
            side_effect=lambda *, outbound_job, **kwargs: {
                "media_verified": True,
                "id": outbound_job.remote_transfer_id,
                "transfer_status": "applied",
                "envelope_receipt": outbound_job.envelope_receipt,
            },
        )
        self.fetch_remote = fetch_patch.start()
        self.addCleanup(fetch_patch.stop)
        secret_patch = patch(
            "lx_annotate.hub.hub_export_worker.resolve_outbound_node_secret",
            return_value="test-secret",
        )
        secret_patch.start()
        self.addCleanup(secret_patch.stop)

    @override_settings(LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY="invalid")
    def test_invalid_cleanup_policy_fails_safe_to_retain(self) -> None:
        self.assertEqual(
            configured_local_cleanup_policy(),
            OutboundHubTransferJob.LocalCleanupPolicy.RETAIN_PROCESSED_MEDIA,
        )

    def _operator(self) -> None:
        user = User.objects.create_user(username="cleanup-operator")
        user.groups.add(Group.objects.get_or_create(name="data:write")[0])
        PortalUserInfo.objects.get_or_create(user=user)[0].centers.add(self.center)
        self.client.force_login(user)
        self.job.local_cleanup_policy = (
            self.job.LocalCleanupPolicy.RETAIN_PROCESSED_MEDIA
        )
        self.job.local_cleanup_status = self.job.LocalCleanupStatus.RETAINED
        self.job.save()

    @patch(
        "lx_annotate.hub.hub_export_worker.resolve_outbound_node_secret",
        return_value="test-secret",
    )
    @patch("lx_annotate.hub.hub_export_worker.fetch_remote_transfer_status")
    def test_operator_can_remove_retained_files_and_repeat(
        self, fetch, _secret
    ) -> None:
        self._operator()
        self.video.raw_file.save("retained-raw.mp4", ContentFile(b"raw"), save=False)
        self.video.save(update_fields=["raw_file"])
        raw_name = self.video.raw_file.name
        assert raw_name is not None
        fetch.return_value = {
            "media_verified": True,
            "id": self.job.remote_transfer_id,
            "transfer_status": "applied",
            "envelope_receipt": self.job.envelope_receipt,
        }
        url = f"/api/media/videos/hub-transfers/{self.job.pk}/local-files/"
        response = self.client.post(url)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["local_files_removed"])
        self.assertEqual(self.client.post(url).status_code, 200)
        fetch.assert_called_once()
        self.assertTrue(fetch.call_args.kwargs["verify_media"])
        self.video.refresh_from_db()
        self.job.refresh_from_db()
        self.assertFalse(self.video.raw_file.name)
        self.assertFalse(self.video.raw_file.storage.exists(raw_name))
        self.assertFalse(self.video.processed_file.name)
        self.assertIsNotNone(self.job.local_files_cleanup_completed_at)
        overview = self.client.get("/api/hub-export/overview/")
        self.assertEqual(overview.status_code, 200, overview.content)
        item = next(
            row for row in overview.json()["items"] if row["id"] == self.video.pk
        )
        self.assertTrue(item["local_files_removed"])
        self.assertEqual(item["recovery"]["blockers"], [])

    @patch(
        "lx_annotate.hub.hub_export_worker.resolve_outbound_node_secret",
        return_value="test-secret",
    )
    @patch("lx_annotate.hub.hub_export_worker.fetch_remote_transfer_status")
    def test_cleanup_requires_fresh_hub_proof_and_center_access(
        self, fetch, _secret
    ) -> None:
        self._operator()
        fetch.return_value = {
            "id": self.job.remote_transfer_id,
            "transfer_status": "applied",
            "envelope_receipt": self.job.envelope_receipt,
        }
        url = f"/api/media/videos/hub-transfers/{self.job.pk}/local-files/"
        self.assertEqual(self.client.post(url).status_code, 409)
        assert self.video.processed_file.name is not None
        self.assertTrue(
            self.video.processed_file.storage.exists(self.video.processed_file.name)
        )
        other = Center.objects.create(name="Other", center_key="other")
        self.video.center = other
        self.video.save(update_fields=["center"])
        self.assertEqual(self.client.post(url).status_code, 403)
        fetch.assert_called_once()
        self.client.logout()
        self.assertEqual(self.client.post(url).status_code, 403)

    def test_dry_run_verifies_candidate_without_deleting(self) -> None:
        result = cleanup_verified_local_processed_video(
            outbound_job_id=str(self.job.pk),
            source_node_key="site-node",
        )

        self.video.refresh_from_db()
        self.job.refresh_from_db()
        self.assertEqual(result.candidate_bytes, len(b"anonymized-processed-video"))
        self.assertFalse(result.applied)
        self.assertTrue(self.fetch_remote.call_args.kwargs["verify_media"])
        self.assertTrue(self.video.processed_file.name)
        self.assertEqual(
            self.job.local_cleanup_status,
            OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
        )

    def test_reaper_preserves_master_when_hub_proof_is_not_current(self) -> None:
        assert self.job.envelope_receipt is not None
        receipt = dict(self.job.envelope_receipt)
        changed_receipt = {**receipt, "ciphertext_sha256": "d" * 64}
        valid_response = {
            "media_verified": True,
            "id": self.job.remote_transfer_id,
            "transfer_status": "applied",
            "envelope_receipt": receipt,
        }
        self.fetch_remote.side_effect = None
        for changed_fields in (
            {"media_verified": False},
            {"transfer_status": "lost"},
            {"transfer_status": "inconsistent"},
            {"envelope_receipt": changed_receipt},
            {"envelope_receipt": None},
            {"id": "another-transfer"},
        ):
            with self.subTest(changed_fields=changed_fields):
                self.fetch_remote.return_value = {**valid_response, **changed_fields}
                summary = reap_verified_local_processed_videos(
                    source_node_key="site-node", apply=True
                )
                self.assertEqual(summary.blocked_job_ids, (str(self.job.pk),))
                self.assertEqual(summary.results, ())
                self.job.refresh_from_db()
                self.video.refresh_from_db()
                self.assertEqual(self.job.local_cleanup_status, "eligible")
                self.assertEqual(self.job.local_status, "completed")
                assert self.video.processed_file.name is not None
                self.assertTrue(
                    self.video.processed_file.storage.exists(
                        self.video.processed_file.name
                    )
                )

    def test_reaper_preserves_master_when_hub_is_unavailable(self) -> None:
        self.fetch_remote.side_effect = requests.ConnectionError("Hub unavailable")
        summary = reap_verified_local_processed_videos(
            source_node_key="site-node", apply=True
        )
        self.assertEqual(summary.blocked_job_ids, (str(self.job.pk),))
        self.job.refresh_from_db()
        self.assertEqual(self.job.local_cleanup_status, "eligible")
        assert self.video.processed_file.name is not None
        self.assertTrue(
            self.video.processed_file.storage.exists(self.video.processed_file.name)
        )

    def test_receipt_change_during_verification_blocks_deletion(self) -> None:
        assert self.job.envelope_receipt is not None
        original_receipt = dict(self.job.envelope_receipt)

        def replace_receipt(**kwargs):
            OutboundHubTransferJob.objects.filter(pk=self.job.pk).update(
                envelope_receipt={**original_receipt, "ciphertext_sha256": "d" * 64}
            )
            return {
                "media_verified": True,
                "id": self.job.remote_transfer_id,
                "transfer_status": "applied",
                "envelope_receipt": original_receipt,
            }

        self.fetch_remote.side_effect = replace_receipt
        with self.assertRaisesRegex(HubExportCleanupBlocked, "receipt changed"):
            cleanup_verified_local_processed_video(
                outbound_job_id=str(self.job.pk),
                source_node_key="site-node",
                apply=True,
            )
        self.job.refresh_from_db()
        self.assertEqual(self.job.local_cleanup_status, "eligible")
        assert self.video.processed_file.name is not None
        self.assertTrue(
            self.video.processed_file.storage.exists(self.video.processed_file.name)
        )

    def test_apply_deletes_only_processed_copy_and_records_completion(self) -> None:
        raw_payload = b"raw-media-must-remain"
        self.video.raw_file.save(
            "raw-remains.mp4", ContentFile(raw_payload), save=False
        )
        self.video.save(update_fields=["raw_file", "date_modified"])
        hls_directory = (
            get_runtime_paths().streamable_videos_processed_media
            / "hls"
            / str(self.video.uuid)
        )
        atomic_write_file(
            destination=hls_directory / "old-segment.ts", content=[b"encrypted HLS"]
        )
        VideoHlsArtifact.objects.create(
            video=self.video, artifact_kind="processed", status="ready"
        )

        result = cleanup_verified_local_processed_video(
            outbound_job_id=str(self.job.pk),
            source_node_key="site-node",
            apply=True,
        )

        self.video.refresh_from_db()
        self.job.refresh_from_db()
        self.assertTrue(result.storage_object_deleted)
        self.assertFalse(self.video.processed_file.name)
        self.assertFalse(hls_directory.exists())
        self.assertFalse(
            VideoHlsArtifact.objects.filter(
                video=self.video, artifact_kind="processed"
            ).exists()
        )
        self.assertTrue(self.video.raw_file.name)
        self.assertEqual(
            self.job.local_cleanup_status,
            OutboundHubTransferJob.LocalCleanupStatus.CLEANED,
        )
        self.assertIsNotNone(self.job.local_cleanup_completed_at)

    def test_retention_choice_preserves_video_and_hls(self) -> None:
        self.job.local_cleanup_policy = (
            OutboundHubTransferJob.LocalCleanupPolicy.RETAIN_PROCESSED_MEDIA
        )
        self.job.save(update_fields=["local_cleanup_policy"])
        hls_directory = (
            get_runtime_paths().streamable_videos_processed_media
            / "hls"
            / str(self.video.uuid)
        )
        atomic_write_file(
            destination=hls_directory / "old-segment.ts", content=[b"encrypted HLS"]
        )
        with self.assertRaisesMessage(HubExportCleanupBlocked, "retains"):
            cleanup_verified_local_processed_video(
                outbound_job_id=str(self.job.pk),
                source_node_key="site-node",
                apply=True,
            )
        self.assertTrue(
            self.video.processed_file.storage.exists(
                str(self.video.processed_file.name)
            )
        )
        self.assertTrue(hls_directory.exists())

    def test_active_media_lease_blocks_before_mutation(self) -> None:
        MediaOperationLease.objects.create(
            video=self.video,
            lease_type=MediaOperationLease.LEASE_STREAM,
            expires_at=timezone.now() + timedelta(minutes=5),
            metadata={"file_type": "processed"},
        )

        with self.assertRaisesMessage(HubExportCleanupBlocked, "lease"):
            cleanup_verified_local_processed_video(
                outbound_job_id=str(self.job.pk),
                source_node_key="site-node",
                apply=True,
            )

        self.video.refresh_from_db()
        self.job.refresh_from_db()
        self.assertTrue(self.video.processed_file.name)
        self.assertEqual(
            self.job.local_cleanup_status,
            OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
        )

    def test_receipt_identity_mismatch_blocks_cleanup(self) -> None:
        assert self.job.envelope_receipt is not None
        receipt = dict(self.job.envelope_receipt)
        receipt["source_node_key"] = "another-site"
        OutboundHubTransferJob.objects.filter(pk=self.job.pk).update(
            envelope_receipt=receipt,
        )

        with self.assertRaisesMessage(HubExportCleanupBlocked, "source node"):
            cleanup_verified_local_processed_video(
                outbound_job_id=str(self.job.pk),
                source_node_key="site-node",
                apply=True,
            )

        self.video.refresh_from_db()
        self.assertTrue(self.video.processed_file.name)

    def test_cleaning_replay_finishes_after_storage_delete(self) -> None:
        self.job.local_cleanup_status = (
            OutboundHubTransferJob.LocalCleanupStatus.CLEANING
        )
        self.job.save(update_fields=["local_cleanup_status", "updated_at"])
        self.assertTrue(
            safe_delete_field_file(self.video.processed_file, missing_ok=False),
        )

        result = cleanup_verified_local_processed_video(
            outbound_job_id=str(self.job.pk),
            source_node_key="site-node",
            apply=True,
        )

        self.video.refresh_from_db()
        self.job.refresh_from_db()
        self.assertTrue(result.applied)
        self.assertFalse(result.storage_object_deleted)
        self.assertFalse(self.video.processed_file.name)
        self.assertEqual(
            self.job.local_cleanup_status,
            OutboundHubTransferJob.LocalCleanupStatus.CLEANED,
        )

    def test_scheduled_task_requires_active_site_node(self) -> None:
        self.source.is_active = False
        self.source.save(update_fields=["is_active"])
        with self.assertRaisesMessage(RuntimeError, "site node"):
            reap_verified_local_processed_videos_task()

        self.video.refresh_from_db()
        self.assertTrue(self.video.processed_file.name)

    def test_reaper_isolates_blocked_job_and_cleans_verified_one(
        self,
    ) -> None:
        blocked_payload = b"blocked-processed-video"
        blocked_digest = hashlib.sha256(blocked_payload).hexdigest()
        blocked_video = VideoFile.objects.create(
            center=self.center,
            state=create_video_state(processed_file_sha256=blocked_digest),
            raw_video_hash="blocked-video-hash",
            processed_video_hash=blocked_digest,
            processed_file=ContentFile(blocked_payload, name="blocked-processed.mp4"),
        )
        # Only the sender identity disagrees; the receipt is otherwise bound
        # to this job's transfer, resource and processed media.
        blocked_receipt = HubMediaEnvelopeReceipt(
            transfer_key="site-node__video__blocked-video-hash__processed_v1",
            source_node_key="another-site",
            source_center_key="site-center",
            target_node_key="hub-node",
            resource_kind="video",
            resource_hash="blocked-video-hash",
            processed_media_hash=blocked_digest,
            plaintext_sha256=blocked_digest,
            plaintext_size=len(blocked_payload),
            recipient_key_id="a" * 64,
            ciphertext_sha256="b" * 64,
            ciphertext_size=len(blocked_payload),
            envelope_fingerprint_sha256="d" * 64,
            receiver_transfer_id="blocked-remote-transfer-id",
            processing_decision="skip_processing_preserved_state",
        )
        blocked_job = OutboundHubTransferJob.objects.create(
            resource_kind=OutboundHubTransferJob.ResourceKind.VIDEO,
            video_file=blocked_video,
            source_center=self.center,
            target_node=self.hub,
            transfer_key="site-node__video__blocked-video-hash__processed_v1",
            local_status=OutboundHubTransferJob.LocalStatus.COMPLETED,
            remote_transfer_id="blocked-remote-transfer-id",
            remote_transfer_status="applied",
            local_cleanup_policy=(
                OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY
            ),
            local_cleanup_status=OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
            # Earlier eligibility puts the blocked job first in the batch.
            local_cleanup_eligible_at=timezone.now() - timedelta(hours=1),
            completed_at=timezone.now(),
            envelope_receipt=blocked_receipt.model_dump(mode="json"),
        )

        summary = reap_verified_local_processed_videos(
            source_node_key="site-node", apply=True
        )

        self.assertEqual(summary.blocked_job_ids, (str(blocked_job.pk),))
        self.assertEqual(
            [result.outbound_job_id for result in summary.results], [str(self.job.pk)]
        )
        self.assertTrue(summary.results[0].storage_object_deleted)
        self.video.refresh_from_db()
        self.job.refresh_from_db()
        blocked_video.refresh_from_db()
        blocked_job.refresh_from_db()
        self.assertFalse(self.video.processed_file.name)
        self.assertEqual(
            self.job.local_cleanup_status,
            OutboundHubTransferJob.LocalCleanupStatus.CLEANED,
        )
        self.assertTrue(blocked_video.processed_file.name)
        self.assertEqual(
            blocked_job.local_cleanup_status,
            OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
        )

    @override_settings(ENDOREG_DEPLOYMENT_ROLE="central_hub")
    def test_central_hub_never_reaps_its_processed_master(self) -> None:
        with self.assertRaises(HubExportCleanupForbiddenOnHub):
            reap_verified_local_processed_videos(
                source_node_key="site-node", apply=True
            )
        with self.assertRaises(HubExportCleanupForbiddenOnHub):
            cleanup_verified_local_processed_video(
                outbound_job_id=str(self.job.pk),
                source_node_key="site-node",
                apply=True,
            )

        self.video.refresh_from_db()
        self.job.refresh_from_db()
        self.assertTrue(self.video.processed_file.name)
        self.assertTrue(
            self.video.processed_file.storage.exists(
                str(self.video.processed_file.name)
            )
        )
        self.assertEqual(
            self.job.local_cleanup_status,
            OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
        )
