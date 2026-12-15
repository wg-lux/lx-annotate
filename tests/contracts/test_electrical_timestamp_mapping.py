"""Synthetic clock mapping and installed-backend import acceptance; no real media."""

from __future__ import annotations

from datetime import datetime
from fractions import Fraction
from pathlib import Path

import pytest
import yaml
from lx_dtypes.models.contracts.electrical_video_alignment import (
    ElectricalFrameAggregationProfile,
    align_electrosurgical_measurements,
    electrical_to_recording_ticks,
    recording_to_electrical_ticks,
)
from lx_dtypes.models.contracts.electrosurgical_measurements import (
    ElectrosurgicalMeasurementSeries,
)
from lx_dtypes.models.contracts.video_provenance import VideoProvenanceBundle


@pytest.fixture
def fixture():
    return yaml.safe_load(
        Path(__file__)
        .with_suffix(".yml")
        .with_name("electrical_timestamp_mapping.yml")
        .read_text()
    )


def test_wall_clock_anchors_roundtrip_to_recording_pts(fixture):
    proof = VideoProvenanceBundle.model_validate(fixture["provenance"])
    sync = proof.synchronization
    assert sync is not None
    origin = datetime.fromisoformat(fixture["wall_clock_origin"])
    for wall_time, anchor in zip(
        fixture["anchor_wall_times"], sync.anchors, strict=True
    ):
        delta = datetime.fromisoformat(wall_time) - origin
        seconds = Fraction(delta.days * 86400 + delta.seconds) + Fraction(
            delta.microseconds, 10**6
        )
        ticks = seconds * sync.electrical_time_base_den / sync.electrical_time_base_num
        assert ticks == anchor.electrical_timestamp
        assert electrical_to_recording_ticks(sync, ticks) == anchor.video_timestamp
        assert recording_to_electrical_ticks(sync, anchor.video_timestamp) == ticks


def test_frame_windows_use_recording_ancestry_and_preserve_terminal_gap(fixture):
    result = align_electrosurgical_measurements(
        VideoProvenanceBundle.model_validate(fixture["provenance"]),
        ElectrosurgicalMeasurementSeries.model_validate(fixture["series"]),
        ElectricalFrameAggregationProfile.model_validate(fixture["profile"]),
    )
    for frame, expected in zip(result.frames, fixture["expected_frames"], strict=True):
        assert frame.presentation_timestamp == expected["pts"]
        assert frame.recording_start_timestamp == expected["recording_pts"]
        assert [frame.sample_start_index, frame.sample_end_index] == expected["samples"]
        assert frame.status == expected["status"]
        assert (frame.channels[0].mean if frame.channels else None) == expected["mean"]
    assert result.status == "incomplete"


def test_measured_drift_is_interpolated_exactly(fixture):
    fixture["provenance"]["synchronization"]["anchors"][1]["electrical_timestamp"] = (
        1202
    )
    sync = VideoProvenanceBundle.model_validate(fixture["provenance"]).synchronization
    assert sync is not None
    assert recording_to_electrical_ticks(sync, 200) == 1101
    assert electrical_to_recording_ticks(sync, 1101) == 200


@pytest.mark.django_db
def test_installed_backend_import_roundtrip_and_generation_refusal(fixture, master_key):
    from endoreg_db.models import Center, VideoFile
    from endoreg_db.services.electrical.measurement_import import (
        import_electrosurgical_measurement,
    )
    from endoreg_db.services.electrical.video_alignment import (
        ElectricalAlignmentUnavailable,
        align_measurement_frames,
        load_measurement_series,
    )
    from endoreg_db.services.video_storage.frame_provenance import (
        persist_frame_provenance,
    )
    from endoreg_db.utils.encryption.encrypted import MAGIC

    proof = VideoProvenanceBundle.model_validate(fixture["provenance"])
    transform = proof.transformations[0]
    persist_frame_provenance(transform)
    video = VideoFile.objects.create(
        center=Center.objects.create(name="synthetic-electrical-mapping"),
        raw_video_hash=transform.source.content_hash,
        processed_video_hash=transform.output.content_hash,
        meta={},
    )
    series = ElectrosurgicalMeasurementSeries.model_validate(fixture["series"])
    profile = ElectricalFrameAggregationProfile.model_validate(fixture["profile"])
    payload = series.model_dump_json().encode()
    imported = import_electrosurgical_measurement(
        video.pk,
        series_payload=payload,
        profile=profile,
        synchronization=proof.synchronization,
    )
    assert imported.created
    repeated = import_electrosurgical_measurement(
        video.pk, series_payload=payload, profile=profile
    )
    assert not repeated.created and repeated.measurement.pk == imported.measurement.pk
    # Raw path read is intentional here: prove ciphertext at rest, never parse it.
    assert Path(imported.measurement.source_file.path).read_bytes().startswith(MAGIC)
    assert load_measurement_series(imported.measurement) == series
    video.refresh_from_db()
    page = align_measurement_frames(
        video,
        imported.measurement,
        expected_generation_content_hash=transform.output.content_hash,
        first_frame=0,
        frame_count=5000,
        channel_ids=("power",),
    )
    assert page.presentation_time_seconds == [0, 0.04, 0.08, 0.12]
    assert [frame.status for frame in page.alignment.frames] == [
        expected["status"] for expected in fixture["expected_frames"]
    ]
    with pytest.raises(ElectricalAlignmentUnavailable) as caught:
        align_measurement_frames(
            video,
            imported.measurement,
            expected_generation_content_hash="c" * 64,
            first_frame=0,
            frame_count=1,
        )
    assert caught.value.code.value == "stale_generation"
