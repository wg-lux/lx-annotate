"""Exercise installed video contracts through JSON reloads and mounted APIs."""

from __future__ import annotations

import json

import pytest
from django.contrib.auth.models import Group, User
from endoreg_db.models import Center, LabelVideoSegment, PortalUserInfo, VideoFile
from lx_dtypes.models.contracts import ValidationError, validate_video_segments_payload
from rest_framework.test import APIClient


def test_saved_video_sequences_can_be_validated_again() -> None:
    sequences = {"instrument": [(12, 34), (56, 78)], "outside": []}

    # JSONField reloads tuples as lists before VideoFile.save validates them.
    reloaded = json.loads(json.dumps(sequences))
    validated = validate_video_segments_payload(reloaded)

    assert validated.as_dict == sequences
    assert (
        validate_video_segments_payload(
            json.loads(json.dumps(validated.as_dict))
        ).as_dict
        == sequences
    )


def test_installed_video_model_accepts_reloaded_json_sequences() -> None:
    sequences = {"instrument": [[12, 34], [56, 78]], "outside": []}
    video = VideoFile(sequences=sequences)

    video.clean()
    video.sequences = json.loads(json.dumps(video.sequences))
    video.clean()

    assert video.sequences == sequences


@pytest.mark.parametrize("coordinates", [[12], [12, 34, 56], [12.5, 34], [True, 34]])
def test_saved_video_sequences_reject_invalid_coordinates(
    coordinates: list[object],
) -> None:
    with pytest.raises(ValidationError):
        validate_video_segments_payload({"instrument": [coordinates]})


@pytest.mark.django_db
def test_installed_video_list_isolates_missing_media(master_key, caplog) -> None:
    """A broken timeline must not hide the other videos in the real API mount."""
    center = Center.objects.create(name="video-list-contract")
    user = User.objects.create_user(username="video-list-contract")
    user.groups.add(Group.objects.get_or_create(name="video:read")[0])
    PortalUserInfo.objects.get_or_create(user=user)[0].centers.add(center)
    healthy = VideoFile.objects.create(center=center, raw_video_hash="healthy-list")
    broken = VideoFile.objects.create(center=center, raw_video_hash="broken-list")
    VideoFile.objects.filter(pk=broken.pk).update(
        processed_file="processed_videos_final/.generations/missing.mp4",
        processed_video_hash="a" * 64,
    )
    segment = LabelVideoSegment.objects.create(
        video_file=broken, start_frame_number=0, end_frame_number=1
    )
    client = APIClient()
    client.force_authenticate(user=user)

    with caplog.at_level("ERROR", logger="endoreg_db.views.media.video_media"):
        response = client.get("/endoreg-api/media/videos/")

    assert response.status_code == 200, response.content
    rows = {row["id"]: row for row in response.json()["results"]}
    assert set(rows) == {healthy.pk, broken.pk}
    assert rows[healthy.pk]["timeline_error"] is None
    assert rows[healthy.pk]["segments"] == []
    assert rows[broken.pk]["status"] == "failed"
    assert rows[broken.pk]["anonymized"] is False
    assert rows[broken.pk]["segments"] is None
    assert "Canonical media is missing" in rows[broken.pk]["timeline_error"]
    assert ".generations" not in rows[broken.pk]["timeline_error"]
    segment.refresh_from_db()
    assert (segment.start_frame_number, segment.end_frame_number) == (0, 1)
    broken.refresh_from_db()
    assert not (broken.meta or {}).get("source_timeline")
