"""Resolve configured YAML label names only inside the authorized study media scope."""

from __future__ import annotations

from django.db.models import F, Q, QuerySet
from endoreg_db.models import (
    ImageClassificationAnnotation,
    Label,
    LabelVideoSegment,
    PatientExamination,
    VideoFile,
)
from lx_dtypes.models.contracts.study_analysis import PlotState, StudyPlotConfiguration


def validate_plot_labels(config: StudyPlotConfiguration) -> None:
    names = {label.reference for label in config.labels if label.source != "endpoint"}
    if names != set(
        Label.objects.filter(name__in=names).values_list("name", flat=True)
    ):
        raise ValueError("plot annotation labels must be provisioned by the dataloader")


def study_plot_labels(
    cases: QuerySet[PatientExamination],
    config: StudyPlotConfiguration,
    video_ids: set[int] | None,
) -> dict[str, dict[str, PlotState]]:
    validate_plot_labels(config)
    videos = (
        VideoFile.objects.filter(
            examination__in=cases,
            center_id=F("examination__patient__center_id"),
            state__anonymization_validated=True,
            state__processed_file_sha256__gt="",
        )
        .filter(Q(patient__isnull=True) | Q(patient_id=F("examination__patient_id")))
        .exclude(processed_file="")
    )
    if video_ids is not None:
        videos = videos.filter(pk__in=video_ids)
    result: dict[str, dict[str, PlotState]] = {}
    for label in config.labels:
        if label.source == "image_annotation":
            observations = (
                ImageClassificationAnnotation.objects.filter(
                    frame__video__in=videos,
                    label__name=label.reference,
                )
                .values_list("frame__video__examination__uuid", "value")
                .distinct()
            )
            for record, value in observations:
                labels = result.setdefault(str(record), {})
                # Presence anywhere in eligible frames; explicit false is evidence,
                # an unannotated examination is not a negative observation.
                if value or label.name not in labels:
                    labels[label.name] = "positive" if value else "negative"
        elif label.source == "video_annotation":
            records = (
                LabelVideoSegment.objects.filter(
                    video_file__in=videos,
                    label__name=label.reference,
                    state__is_validated=True,
                )
                .values_list("video_file__examination__uuid", flat=True)
                .distinct()
            )
            for record in records:
                result.setdefault(str(record), {})[label.name] = "positive"
    return result
