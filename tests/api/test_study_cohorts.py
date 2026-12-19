from __future__ import annotations

from datetime import date

import pytest
from django.contrib.auth.models import Group, User
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from endoreg_db.models import (
    AIDataSet,
    AnonymExaminationReport,
    Center,
    Examination,
    Finding,
    Frame,
    ImageClassificationAnnotation,
    Label,
    Patient,
    PatientExamination,
    PatientFinding,
    PortalUserInfo,
    RawPdfFile,
    VideoFile,
)
from endoreg_db.services.media.state import update_media_state
from rest_framework.test import APIClient

from lx_annotate.models import StudyCohort
from tests.media_state_helpers import create_report_state, create_video_state

pytestmark = pytest.mark.django_db
BASE = "/endoreg-api/media/studies/cohorts/"


@pytest.fixture
def setup_cohorts(master_key):
    user = User.objects.create_user(username="cohort-owner")
    user.groups.add(Group.objects.get_or_create(name="patient:write")[0])
    center = Center.objects.create(name="cohort-center")
    PortalUserInfo.objects.create(user=user).centers.add(center)
    client = APIClient()
    client.force_authenticate(user)
    datasets = [AIDataSet.objects.create(name=f"Cohort dataset {i}") for i in range(2)]
    return client, user, center, datasets


def definition(dataset_ids=()):
    return {
        "name": "Follow-up study",
        "hypothesis": "Explicit study hypothesis",
        "filters": {"limit": 100},
        "dataset_ids": list(dataset_ids),
    }


def test_authorized_study_choices_round_trip_without_changing_baseline(setup_cohorts):
    from lx_dtypes.utils.study_setup_yaml import parse_study_setup_yaml

    client, _, _, _ = setup_cohorts
    edits = {
        "document_type": [
            {"value": "histology_draft", "de": "Vorläufige Histologie"},
            {"value": "report_draft", "selectable": False},
        ],
        "gender": [{"value": "other", "de": "Weitere Angabe"}],
    }
    response = client.post(
        BASE, {**definition(), "study_metadata": {"vocabulary": edits}}, format="json"
    )
    assert response.status_code == 201, response.data
    cohort_id = response.data["id"]
    exported = client.get(f"{BASE}{cohort_id}/definition/")
    parsed = parse_study_setup_yaml(exported.content.decode())
    assert (
        parsed.cohorts[0].study_metadata.model_dump(mode="json")["vocabulary"] == edits
    )
    dropdown = "/endoreg-api/anonymization/document-types/dropdown/"
    scoped = client.get(dropdown, {"cohort_id": cohort_id})
    assert scoped.status_code == 200
    labels = {row["value"]: row["label"] for row in scoped.json()}
    assert labels["histology_draft"] == "Vorläufige Histologie"
    assert "report_draft" not in labels
    baseline = client.get(dropdown, {"language": "en"}).json()
    assert {"value": "report_draft", "label": "Draft report"} in baseline


@pytest.mark.parametrize("assigned", [True, False])
def test_received_vocabulary_applies_without_rewriting_source_definition(
    setup_cohorts, assigned
):
    from datetime import UTC

    from endoreg_db.models import NetworkNode
    from endoreg_db.services.studies.vocabulary_publication import (
        StudyVocabularyPublication,
        effective_vocabulary_digest,
        receive_vocabulary,
    )
    from lx_dtypes.models.contracts.study_metadata import StudyMetadata
    from lx_dtypes.utils.study_setup_yaml import parse_study_setup_yaml

    client, _, _, _ = setup_cohorts
    created = client.post(BASE, definition(), format="json")
    assert created.data["vocabulary_managed"] is False
    cohort = StudyCohort.objects.get(pk=created.data["id"])
    if not assigned:
        cohort.study = None
        cohort.save()
    url = f"{BASE}{cohort.pk}/"
    node = NetworkNode.objects.create(node_key="publisher", display_name="Publisher")
    edits = {"document_type": [{"value": "report_final", "de": "Abschlussbericht"}]}
    overrides = StudyMetadata.model_validate({"vocabulary": edits}).vocabulary
    publication = StudyVocabularyPublication(
        study_uuid=cohort.study.uuid if cohort.study else None,
        cohort_uuid=cohort.definition_uuid,
        source_node_key=node.node_key,
        revision=cohort.updated_at.astimezone(UTC).isoformat(),
        vocabulary=overrides,
        effective_digest=effective_vocabulary_digest(overrides),
    )
    assert receive_vocabulary(node, publication).status == "review"
    reviews = "/endoreg-api/media/studies/vocabulary/conflicts/"
    pending = client.get(reviews)
    assert pending.status_code == 200, pending.data
    (change,) = pending.data
    assert change["cohort_id"] == cohort.pk
    assert not client.get(url).data["study_metadata"].get("vocabulary")
    decision = {
        **{key: change[key] for key in ("id", "digest", "snapshot_digest")},
        "decisions": [
            {
                "group": "document_type",
                "value": "report_final",
                "action": "map",
                "target": "report_final",
            }
        ],
        "dataset_mode": "in_place",
    }
    response = client.post(reviews, decision, format="json")
    assert response.status_code == 200, response.data
    assert client.post(reviews, decision, format="json").status_code == 409
    saved = client.get(url).data
    assert saved["vocabulary_managed"] is True
    assert saved["study_metadata"]["vocabulary"] == edits
    dropdown = "/endoreg-api/anonymization/document-types/dropdown/"
    report = {"value": "report_final", "label": "Abschlussbericht"}
    assert report in client.get(dropdown, {"cohort_id": cohort.pk}).json()
    assert report not in client.get(dropdown).json()
    modified = {**definition(), "name": "Changed name"}
    assert client.put(url, modified, format="json").status_code == 400
    modified["study_metadata"] = saved["study_metadata"]
    updated = client.put(url, modified, format="json")
    assert updated.status_code == 200, updated.data
    assert updated.data["vocabulary_managed"] is True
    assert updated.data["study_id"] == cohort.study_id
    assert updated.data["name"] == "Changed name"
    document = parse_study_setup_yaml(client.get(url + "definition/").content.decode())
    assert not document.cohorts[0].study_metadata.vocabulary
    assert client.delete(url).status_code == 409
    assert StudyCohort.objects.filter(pk=cohort.pk).exists()


def test_label_configuration_save_reload_and_yaml_preserve_identity(setup_cohorts):
    from lx_dtypes.utils.study_setup_yaml import parse_study_setup_yaml

    client, _, _, _ = setup_cohorts
    label = Label.objects.create(name="study_low_quality")
    presentation = {
        "locked": True,
        "labels": [
            {
                "name": label.name,
                "display_name": "Low image quality",
                "color": "#336699",
            }
        ],
        "scopes": [
            {"name": "basic", "display_name": "Basic review", "labels": [label.name]}
        ],
    }
    payload = {**definition(), "study_metadata": {"label_presentation": presentation}}
    response = client.post(BASE, payload, format="json")
    assert response.status_code == 201, response.data
    url = f"{BASE}{response.data['id']}/"
    assert client.get(url).data["study_metadata"]["label_presentation"] == presentation
    parsed = parse_study_setup_yaml(client.get(f"{url}definition/").content.decode())
    config = parsed.cohorts[0].study_metadata.label_presentation
    assert config is not None
    assert config.model_dump(mode="json") == presentation
    label.refresh_from_db()
    assert label.name == "study_low_quality"


def test_unknown_label_configuration_does_not_create_study(setup_cohorts):
    client, _, _, _ = setup_cohorts
    payload = {
        **definition(),
        "study_metadata": {
            "label_presentation": {
                "locked": True,
                "labels": [{"name": "missing_study_label"}],
            }
        },
    }
    response = client.post(BASE, payload, format="json")
    assert response.status_code == 400
    assert not StudyCohort.objects.exists()


def analysis_metadata():
    rule = {"predicates": [{"classification": "result", "operator": "present"}]}
    return {
        "terminology_requirements": [{"module": "research", "version": "1.0.0"}],
        "analysis_definitions": [
            {
                "name": "Observed outcomes",
                "module": "research",
                "version": "1.0.0",
                "unit_finding": "lesion",
                "groups": [{"name": "All", "rule": rule}],
                "endpoints": [{"name": "Outcome", "positive": rule, "negative": rule}],
                "unresolved_requirements": ["Confirm outcome coding"],
            }
        ],
    }


def test_statistics_requires_owned_explicit_dataset_and_rejects_browser_records(
    setup_cohorts,
):
    client, _, _, _ = setup_cohorts
    cohort_id = client.post(BASE, definition(), format="json").data["id"]
    url = f"{BASE}{cohort_id}/statistics/"
    assert client.post(url, {}, format="json").status_code == 400
    assert client.post(url, {"records": []}, format="json").status_code == 400
    other = User.objects.create_user(username="statistics-other", is_superuser=True)
    client.force_authenticate(other)
    assert client.post(url, {}, format="json").status_code == 404
    client.force_authenticate(None)
    assert client.post(url, {}, format="json").status_code in (401, 403)


def test_statistics_reports_drafts_missing_records_and_ignores_preview_limit(
    setup_cohorts,
):
    client, _, center, datasets = setup_cohorts
    first, _ = add_video(center, datasets[0])
    second, _ = add_video(center, datasets[1])
    data = definition([row.pk for row in datasets])
    data["filters"] = {"limit": 1}
    cohort_id = client.post(BASE, data, format="json").data["id"]
    StudyCohort.objects.filter(pk=cohort_id).update(study_metadata=analysis_metadata())
    response = client.post(f"{BASE}{cohort_id}/statistics/", {}, format="json")
    assert response.status_code == 200
    assert response.data["dataset_examination_count"] == 2
    assert response.data["missing_record_count"] == 2
    assert response.data["evaluated_examination_count"] == 0
    assert response.data["analyses"] == []
    assert response.data["skipped_analyses"][0]["reason"] == "draft"
    assert str(first.uuid) not in str(response.data)
    assert str(second.uuid) not in str(response.data)
    assert response["Cache-Control"] == "private, no-store"


def test_statistics_revalidates_stored_identity_and_center_access(setup_cohorts):
    client, _, center, datasets = setup_cohorts
    examination, _ = add_video(center, datasets[0])
    cohort_id = client.post(BASE, definition([datasets[0].pk]), format="json").data[
        "id"
    ]
    StudyCohort.objects.filter(pk=cohort_id).update(study_metadata=analysis_metadata())
    PatientExamination.objects.filter(pk=examination.pk).update(
        dtypes_record={
            "patient": "wrong-patient",
            "examination": examination.examination.name,
        }
    )
    url = f"{BASE}{cohort_id}/statistics/"
    response = client.post(url, {}, format="json")
    assert response.status_code == 400
    assert "wrong-patient" not in str(response.data)
    other_center = Center.objects.create(name="statistics-forbidden-center")
    Patient.objects.filter(pk=examination.patient_id).update(center=other_center)
    datasets[0].examinations.add(examination)
    assert client.post(url, {}, format="json").status_code == 403


@pytest.fixture
def ready_analysis_metadata(monkeypatch):
    from lx_dtypes.models.interface.KnowledgeBase import KnowledgeBase

    kb = KnowledgeBase.model_validate(
        {
            "config": {"name": "research", "version": "1.0.0"},
            "examination": {
                "cohort-examination": {
                    "name": "cohort-examination",
                    "findings": ["lesion"],
                }
            },
            "finding": {"lesion": {"name": "lesion", "classifications": ["result"]}},
            "classification": {
                "result": {"name": "result", "classification_choices": ["yes", "no"]}
            },
            "classification_choice": {name: {"name": name} for name in ("yes", "no")},
        }
    )
    monkeypatch.setattr(
        "lx_annotate.services.study_eligibility.load_registered_package",
        lambda module, *, version: kb,
    )
    metadata = analysis_metadata()
    analysis = metadata["analysis_definitions"][0]
    analysis["status"] = "ready"
    analysis["unresolved_requirements"] = []
    for branch, choice in (("positive", "yes"), ("negative", "no")):
        analysis["endpoints"][0][branch] = {
            "predicates": [
                {"classification": "result", "operator": "eq", "value": choice}
            ]
        }
    return metadata


def test_statistics_evaluates_every_lesion_with_exact_package_coverage(
    setup_cohorts, ready_analysis_metadata
):
    from uuid import uuid4

    client, _, center, datasets = setup_cohorts
    metadata = ready_analysis_metadata
    for dataset, version in zip(datasets, ("1.0.0", "2.0.0"), strict=True):
        examination, _ = add_video(center, dataset)
        findings = []
        for choice in ("yes", "no"):
            finding_id, group_id = str(uuid4()), str(uuid4())
            findings.append(
                {
                    "uuid": finding_id,
                    "finding": "lesion",
                    "patient_examination": "cohort-examination",
                    "patient_finding_classifications": [
                        {
                            "uuid": group_id,
                            "patient_finding": finding_id,
                            "patient_finding_classification_choices": [
                                {
                                    "classification": "result",
                                    "classification_choice": choice,
                                    "patient_finding_classifications": group_id,
                                }
                            ],
                        }
                    ],
                }
            )
        PatientExamination.objects.filter(pk=examination.pk).update(
            knowledge_base_module="research",
            knowledge_base_version=version,
            dtypes_record={
                "uuid": str(examination.uuid),
                "patient": str(examination.patient_id),
                "examination": "cohort-examination",
                "knowledge_base_module": "research",
                "knowledge_base_version": version,
                "patient_findings": findings,
            },
        )
    data = definition([row.pk for row in datasets])
    data["filters"] = {"limit": 1}
    data["study_metadata"] = metadata
    saved = client.post(BASE, data, format="json")
    assert saved.status_code == 201, saved.data
    response = client.post(f"{BASE}{saved.data['id']}/statistics/", {}, format="json")
    assert response.status_code == 200, response.data
    result = response.data["analyses"][0]
    assert response.data["dataset_examination_count"] == 2
    assert response.data["evaluated_examination_count"] == 1
    assert result["package_mismatch_record_count"] == 1
    assert result["total_records"] == 1
    assert result["total_units"] == 2
    assert result["endpoints"][0]["numerator"] == 1
    assert result["endpoints"][0]["denominator"] == 2


def test_bidirectional_many_to_many_links_survive_reload_and_unlink(setup_cohorts):
    client, user, _, datasets = setup_cohorts
    first = client.post(BASE, definition([row.pk for row in datasets]), format="json")
    second = client.post(BASE, definition(), format="json")
    assert first.status_code == second.status_code == 201
    url = (
        f"/endoreg-api/settings/application/ai_datasets/{datasets[0].pk}/study_cohorts/"
    )
    link = {"cohort_id": second.data["id"], "linked": True}
    assert client.post(url, link, format="json").status_code == 200
    assert client.post(url, link, format="json").status_code == 200
    assert len(client.get(url).data) == 2
    assert StudyCohort.objects.get(pk=first.data["id"]).datasets.count() == 2
    assert client.post(url, {**link, "linked": False}, format="json").status_code == 200
    assert len(client.get(url).data) == 1
    assert (
        StudyCohort.objects.get(pk=second.data["id"], created_by=user).datasets.count()
        == 0
    )
    assert datasets[0].image_annotations.count() == 0


def test_independent_study_crud_and_statistics_on_shared_dataset(
    setup_cohorts, ready_analysis_metadata
):
    from endoreg_db.models.other.study_cohort import StudyCohort as StoredCohort

    client, user, center, datasets = setup_cohorts
    dataset = datasets[0]
    examination, video = add_video(center, dataset)
    payload = {**definition([dataset.pk]), "study_metadata": ready_analysis_metadata}
    first = client.post(BASE, {**payload, "name": "All examinations"}, format="json")
    second = client.post(BASE, {**payload, "name": "Follow-up only"}, format="json")
    assert first.status_code == second.status_code == 201
    first_row, second_row = (
        StoredCohort.objects.get(pk=response.data["id"], created_by=user)
        for response in (first, second)
    )
    assert first_row.study_id and second_row.study_id
    assert first_row.study_id != second_row.study_id
    assert set(dataset.study_cohorts.values_list("pk", flat=True)) == {
        first_row.pk,
        second_row.pk,
    }
    first_url, second_url = (f"{BASE}{row.pk}/" for row in (first_row, second_row))
    original = client.get(first_url).data
    updated = {
        **payload,
        "name": "Later follow-up",
        "filters": {"date_from": "2027-01-01"},
    }
    response = client.put(second_url, updated, format="json")
    assert response.status_code == 200, response.data
    second_row.refresh_from_db()
    assert second_row.filters["date_from"] == "2027-01-01"
    assert second_row.name == updated["name"]
    assert client.get(first_url).data == original

    def examination_count(url):
        response = client.post(f"{url}statistics/", {}, format="json")
        assert response.status_code == 200, response.data
        return response.data["dataset_examination_count"]

    assert examination_count(first_url) == 1
    assert examination_count(second_url) == 0
    assert client.delete(second_url).status_code == 204
    assert not StoredCohort.objects.filter(pk=second_row.pk).exists()
    assert client.get(second_url).status_code == 404
    assert dataset.study_cohorts.get().pk == first_row.pk
    assert VideoFile.objects.filter(pk=video.pk, examination=examination).exists()
    assert examination_count(first_url) == 1


def test_cohort_validation_does_not_echo_submitted_values(setup_cohorts):
    client, _, _, datasets = setup_cohorts
    invalid = "sensitive-input"
    payload = definition([invalid])
    saved = client.post(BASE, definition(), format="json")
    detail_url = f"{BASE}{saved.data['id']}/"
    link_url = (
        f"/endoreg-api/settings/application/ai_datasets/{datasets[0].pk}/study_cohorts/"
    )
    for method, url, data in (
        (client.post, BASE, payload),
        (client.post, f"{BASE}preview/", payload),
        (client.post, link_url, {"cohort_id": invalid, "linked": True}),
        (client.delete, detail_url, {"collection_entry_count": invalid}),
    ):
        response = method(url, data, format="json")
        assert response.status_code == 400
        assert invalid.encode() not in response.content
    assert StudyCohort.objects.get().pk == saved.data["id"]


def test_cohort_definition_validated_at_model_and_api_boundaries(setup_cohorts):
    client, user, _, _ = setup_cohorts
    assert (
        client.post(
            BASE, {**definition(), "filters": {"has_video": "false"}}, format="json"
        ).status_code
        == 400
    )
    assert (
        client.post(BASE, {**definition(), "name": " "}, format="json").status_code
        == 400
    )
    assert client.post(BASE, definition([999999]), format="json").status_code == 400
    assert StudyCohort.objects.count() == 0
    with pytest.raises(ValidationError):
        StudyCohort.objects.create(
            created_by=user, name="Study", hypothesis="Why", filters={"limit": 501}
        )


def test_saved_cohorts_require_authentication_and_ownership(setup_cohorts):
    client, _, _, datasets = setup_cohorts
    cohort_id = client.post(BASE, definition(), format="json").data["id"]
    other = User.objects.create_user(username="other-cohort-owner", is_superuser=True)
    client.force_authenticate(other)
    assert client.get(BASE).data == []
    assert (
        client.put(f"{BASE}{cohort_id}/", definition(), format="json").status_code
        == 404
    )
    url = (
        f"/endoreg-api/settings/application/ai_datasets/{datasets[0].pk}/study_cohorts/"
    )
    assert (
        client.post(
            url, {"cohort_id": cohort_id, "linked": True}, format="json"
        ).status_code
        == 404
    )
    client.force_authenticate(None)
    assert client.get(BASE).status_code in (401, 403)


def add_video(center, dataset, *, linked=True, real=False, validated=True):
    patient = Patient.objects.create(
        first_name="Pseudonym",
        last_name="Study",
        dob=date(1970, 1, 1),
        center=center,
        patient_hash=f"cohort-patient-{dataset.pk}-{linked}-{real}-{validated}",
        is_real_person=real,
    )
    examination = PatientExamination.objects.create(
        patient=patient,
        examination=Examination.objects.get_or_create(name="cohort-examination")[0],
        date_start=date(2026, 1, 1),
    )
    video = VideoFile.objects.create(
        center=center,
        patient=patient,
        examination=examination if linked else None,
        state=create_video_state(
            anonymization_validated=validated, processed_file_sha256="a" * 64
        ),
        raw_video_hash=f"cohort-video-{dataset.pk}-{linked}-{real}-{validated}",
        processed_file=SimpleUploadedFile(
            "cohort.mp4", b"processed study test artifact"
        ),
    )
    frame = Frame.objects.create(video=video, frame_number=1)
    annotation = ImageClassificationAnnotation.objects.create(
        frame=frame,
        label=Label.objects.get_or_create(name="cohort-label")[0],
        value=True,
    )
    dataset.image_annotations.add(annotation)
    return examination, video


def test_preview_uses_union_of_datasets_and_explains_exclusions(setup_cohorts):
    client, _, center, datasets = setup_cohorts
    first, video = add_video(center, datasets[0])
    second, _ = add_video(center, datasets[1])
    add_video(center, datasets[0], linked=False)
    add_video(center, datasets[0], real=True)
    add_video(center, datasets[0], validated=False)
    # Shared annotation membership must not duplicate patients or videos.
    datasets[1].image_annotations.add(
        datasets[0].image_annotations.filter(frame__video=video).get()
    )
    response = client.post(
        f"{BASE}preview/", definition([row.pk for row in datasets]), format="json"
    )
    assert response.status_code == 200, response.data
    assert {row["patient_examination_id"] for row in response.data["cases"]} == {
        first.pk,
        second.pk,
    }
    assert response.data["eligibility"] == {
        "dataset_count": 2,
        "dataset_video_count": 5,
        "missing_examination_video_count": 1,
        "conflicting_patient_video_count": 0,
        "candidate_examination_count": 4,
        "pseudonymous_examination_count": 3,
        "displayed_patient_count": 2,
    }
    empty = AIDataSet.objects.create(name="Empty cohort dataset")
    response = client.post(f"{BASE}preview/", definition([empty.pk]), format="json")
    assert response.data["cases"] == []
    assert response.data["eligibility"]["candidate_examination_count"] == 0


def test_multicenter_report_and_video_follow_current_center_access(setup_cohorts):
    client, user, first, datasets = setup_cohorts
    second = Center.objects.create(
        name="referral-center", display_name="Überweisungszentrum"
    )
    profile = PortalUserInfo.objects.get(user=user)
    case, video = add_video(first, datasets[0])
    report = RawPdfFile.objects.create(
        examination=case,
        center=second,
        pdf_hash="b" * 64,
        state=create_report_state(
            anonymization_validated=True, processed_file_sha256="c" * 64
        ),
        processed_file=SimpleUploadedFile("study.pdf", b"processed study report"),
    )
    data = definition([datasets[0].pk])
    data["filters"].update(has_report=True, has_video=True)

    def preview():
        response = client.post(f"{BASE}preview/", data, format="json")
        assert response.status_code == 200, response.data
        return response.data

    assert preview()["cases"] == []
    assert client.get(f"{BASE}centers/").data == [
        {"key": first.center_key, "label": first.display_name}
    ]
    full_report = AnonymExaminationReport.objects.create(
        patient=case.patient, patient_examination=case, center=second
    )
    RawPdfFile.objects.filter(pk=report.pk).update(
        examination=None, anonym_examination_report=full_report
    )
    assert preview()["cases"] == []
    profile.centers.add(second)
    assert {"key": second.center_key, "label": second.display_name} in client.get(
        f"{BASE}centers/"
    ).data
    (row,) = preview()["cases"]
    assert set(row["center_keys"]) == {first.center_key, second.center_key}
    assert [item["id"] for item in row["reports"]] == [report.pk]
    assert [item["id"] for item in row["videos"]] == [video.pk]
    # A non-member video on the same examination is also read by cohort consumers.
    VideoFile.objects.filter(pk=video.pk).update(center=second)
    datasets[0].examinations.add(case)
    datasets[0].image_annotations.clear()
    RawPdfFile.objects.filter(pk=report.pk).update(
        center=first, examination=case, anonym_examination_report=None
    )
    profile.centers.remove(second)
    assert preview()["cases"] == []


def test_dataset_outside_center_scope_is_rejected(setup_cohorts):
    client, _, _, datasets = setup_cohorts
    foreign = Center.objects.create(name="foreign-cohort-center")
    add_video(foreign, datasets[0])
    response = client.post(BASE, definition([datasets[0].pk]), format="json")
    assert response.status_code == 403
    assert StudyCohort.objects.count() == 0
    assert (
        client.post(
            f"{BASE}preview/", definition([datasets[0].pk]), format="json"
        ).status_code
        == 403
    )


def test_empty_dataset_scope_does_not_expose_other_centers(setup_cohorts):
    client, _, center, datasets = setup_cohorts
    expected, _ = add_video(center, datasets[0])
    add_video(Center.objects.create(name="other-center"), datasets[1])
    response = client.post(f"{BASE}preview/", definition(), format="json")
    assert response.status_code == 200
    assert [row["patient_examination_id"] for row in response.data["cases"]] == [
        expected.pk
    ]


def test_definition_download_round_trips_shared_yaml_and_stays_outside_terminology(
    setup_cohorts, settings, tmp_path
):
    from lx_dtypes.utils.study_setup_yaml import parse_study_setup_yaml

    settings.CONFIG_ROOT = tmp_path / "config"
    settings.TERMINOLOGY_ROOT = tmp_path / "terminology"
    client, user, _, datasets = setup_cohorts
    response = client.post(BASE, definition([datasets[0].pk]), format="json")
    assert response.status_code == 201, response.data
    cohort_id = response.data["id"]
    artifacts = list(settings.CONFIG_ROOT.rglob("*.yml"))
    assert len(artifacts) == 1
    response = client.get(f"{BASE}{cohort_id}/definition/")
    assert response.status_code == 200
    assert response.content == artifacts[0].read_bytes()
    parsed = parse_study_setup_yaml(response.content.decode())
    assert parsed.cohorts[0].name == definition()["name"]
    assert parsed.cohorts[0].dataset_refs == [parsed.datasets[0].definition_id]
    assert not settings.TERMINOLOGY_ROOT.exists()
    other = User.objects.create_user(username="definition-non-owner")
    other.groups.add(Group.objects.get_or_create(name="patient:read")[0])
    client.force_authenticate(other)
    assert client.get(f"{BASE}{cohort_id}/definition/").status_code == 404


def test_definition_write_failure_rolls_back_cohort(setup_cohorts, monkeypatch):
    def fail(**kwargs):
        raise OSError("configuration volume unavailable")

    monkeypatch.setattr(
        "lx_annotate.services.study_definitions.atomic_write_file", fail
    )
    client, _, _, _ = setup_cohorts
    with pytest.raises(OSError, match="configuration volume unavailable"):
        client.post(BASE, definition(), format="json")
    assert not StudyCohort.objects.exists()


def test_saved_definition_revisions_and_metadata_are_stable(setup_cohorts):
    from lx_dtypes.utils.study_setup_yaml import parse_study_setup_yaml

    client, _, center, datasets = setup_cohorts
    data = definition([datasets[0].pk])
    data["study_metadata"] = {
        "participating_centers": [
            {"center_key": center.center_key, "name": center.name}
        ],
        "age_groups": [{"name": "Adults", "minimum_age": 18, "maximum_age": 65}],
    }
    created = client.post(BASE, data, format="json")
    assert created.status_code == 201, created.data
    url = f"{BASE}{created.data['id']}/"
    initial = client.get(f"{url}definition/").content
    parsed = parse_study_setup_yaml(initial.decode())
    assert parsed.cohorts[0].study_metadata.age_groups[0].minimum_age == 18
    assert parsed.definition_version == "1.0.0"
    datasets[0].name = "Renamed after study saved"
    datasets[0].save()
    assert client.get(f"{url}definition/").content == initial
    assert client.put(url, data, format="json").status_code == 200
    revised = parse_study_setup_yaml(client.get(f"{url}definition/").content.decode())
    assert revised.definition_version == "1.0.1"
    assert revised.datasets[0].name == datasets[0].name
    assert client.put(url, data, format="json").status_code == 200
    assert (
        parse_study_setup_yaml(client.get(f"{url}definition/").content.decode())
        == revised
    )


def add_eligible_media(case):
    return VideoFile.objects.create(
        center=case.patient.center,
        patient=case.patient,
        examination=case,
        state=create_video_state(
            anonymization_validated=True,
            processed_file_sha256="b" * 64,
        ),
        raw_video_hash=f"eligibility-video-{case.pk}",
        processed_file=SimpleUploadedFile("eligibility.mp4", b"processed test video"),
    )


def test_preview_enforces_age_at_examination_and_participating_center(setup_cohorts):
    client, _, center, _ = setup_cohorts
    examination = Examination.objects.create(name="age-study-examination")
    expected = []
    for i, (dob, start, accepted) in enumerate(
        [
            (date(2008, 6, 15), date(2026, 6, 14), False),
            (date(2008, 6, 15), date(2026, 6, 15), True),
            (date(1960, 6, 15), date(2026, 6, 14), True),
            (date(1960, 6, 15), date(2026, 6, 15), False),
            (None, date(2026, 6, 15), False),
            (date(2000, 1, 1), None, False),
            (date(2030, 1, 1), date(2026, 1, 1), False),
            (date(2008, 2, 29), date(2026, 2, 28), False),
            (date(2008, 2, 29), date(2026, 3, 1), True),
        ]
    ):
        patient = Patient.objects.create(
            first_name="Study",
            last_name="Age",
            dob=dob,
            center=center,
            is_real_person=False,
            patient_hash=f"age-boundary-{i}",
        )
        case = PatientExamination.objects.create(
            patient=patient, examination=examination, date_start=start
        )
        add_eligible_media(case)
        if accepted:
            expected.append(case.pk)
    data = definition()
    data["study_metadata"] = {
        "participating_centers": [
            {"center_key": center.center_key, "name": center.name}
        ],
        "age_groups": [{"name": "18 through 65", "minimum_age": 18, "maximum_age": 65}],
    }
    result = client.post(f"{BASE}preview/", data, format="json")
    assert result.status_code == 200, result.data
    assert {row["patient_examination_id"] for row in result.data["cases"]} == set(
        expected
    )
    data["study_metadata"]["participating_centers"][0]["center_key"] = "other-center"
    assert client.post(f"{BASE}preview/", data, format="json").data["cases"] == []


def test_versioned_criteria_use_all_criteria_any_exact_reference_and_active_findings(
    setup_cohorts, monkeypatch
):
    from types import SimpleNamespace

    client, _, center, _ = setup_cohorts
    examination = Examination.objects.create(name="versioned-examination")
    finding = Finding.objects.create(name="versioned-finding")
    loaded = []

    def load(module, *, version):
        loaded.append((module, version))
        return SimpleNamespace(
            get_examination=lambda name: {examination.name: examination}[name],
            get_finding=lambda name: {finding.name: finding}[name],
        )

    monkeypatch.setattr(
        "lx_annotate.services.study_eligibility.load_registered_package", load
    )
    expected = []
    for i, (version, active) in enumerate(
        [
            ("1.0.0", True),
            ("2.0.0", True),
            ("3.0.0", True),
            ("", True),
            ("1.0.0", False),
        ]
    ):
        patient = Patient.objects.create(
            first_name="Study",
            last_name="Versions",
            center=center,
            is_real_person=False,
            patient_hash=f"versioned-{i}",
        )
        case = PatientExamination.objects.create(
            patient=patient,
            examination=examination,
            date_start=date(2026, 1, 1),
            knowledge_base_module="research" if version else "",
            knowledge_base_version=version,
        )
        if active:
            PatientFinding.objects.create(patient_examination=case, finding=finding)
        add_eligible_media(case)
        if version in ("1.0.0", "2.0.0") and active:
            expected.append(case.pk)
    versions = ("1.0.0", "2.0.0")
    data = definition()
    data["study_metadata"] = {
        "terminology_requirements": [
            {"module": "research", "version": v} for v in versions
        ],
        "inclusion_criteria": [
            {
                "name": kind,
                "concepts": [
                    {"module": "research", "version": v, "kind": kind, "name": name}
                    for v in versions
                ],
            }
            for kind, name in (
                ("examination", examination.name),
                ("finding", finding.name),
            )
        ],
    }
    result = client.post(f"{BASE}preview/", data, format="json")
    assert result.status_code == 200, result.data
    assert set(loaded) == {("research", v) for v in versions}
    assert {row["patient_examination_id"] for row in result.data["cases"]} == set(
        expected
    )
    # The doctor documented a finding on a case with no active live finding.
    # The selected source must determine both this criterion and the saved finding filter.
    from endoreg_db.models.report.patient_examination_report import (
        PatientExaminationReport,
    )
    from lx_dtypes.models.contracts.dtypes_record_persistence import (
        DtypesRecordPersistencePayload,
    )

    report_record = DtypesRecordPersistencePayload.model_validate(
        {
            "patient": str(case.patient_id),
            "examination": examination.name,
            "knowledge_base_module": "research",
            "knowledge_base_version": "1.0.0",
            "patient_findings": [
                {"finding": finding.name, "patient_examination": examination.name}
            ],
        }
    )
    PatientExaminationReport.objects.create(
        patient_examination=case,
        author_profession="physician",
        updated_by=User.objects.get(username="cohort-owner"),
        template_name="preview",
        status="final",
        dtypes_record=report_record.model_dump(mode="json"),
    )
    data["study_metadata"]["preferred_report_profession"] = "physician"
    data["filters"]["finding"] = finding.name.upper()
    selected = client.post(f"{BASE}preview/", data, format="json")
    assert selected.status_code == 200, selected.data
    assert [row["patient_examination_id"] for row in selected.data["cases"]] == [
        case.pk
    ]
    assert selected.data["cases"][0]["findings"] == [finding.name]
    assert selected.data["cases"][0]["examinations"][0]["study_finding_names"] == [
        finding.name
    ]
    assert selected.data["options"]["findings"] == [finding.name]
    data["study_metadata"]["inclusion_criteria"][0]["concepts"][0]["name"] = "missing"
    assert client.post(f"{BASE}preview/", data, format="json").status_code == 400
    assert client.post(BASE, data, format="json").status_code == 400
    assert not StudyCohort.objects.exists()


def test_unavailable_terminology_fails_before_save_or_preview(setup_cohorts):
    client, _, _, _ = setup_cohorts
    data = definition()
    data["study_metadata"] = {
        "terminology_requirements": [
            {"module": "missing-study-package", "version": "9.0.0"}
        ]
    }
    for url in (BASE, f"{BASE}preview/"):
        response = client.post(url, data, format="json")
        assert response.status_code == 400
        assert b"missing-study-package" not in response.content
    assert not StudyCohort.objects.exists()


def test_real_packaged_terminology_resolves_and_round_trips_in_download(
    setup_cohorts, tmp_path, monkeypatch
):
    from lx_dtypes import packages
    from lx_dtypes.knowledge_bases import get_packaged_knowledge_base
    from lx_dtypes.terminology.terminology_loader import load_module_kb
    from lx_dtypes.terminology.terminology_service import TerminologyService
    from lx_dtypes.utils.study_setup_yaml import parse_study_setup_yaml

    descriptor = get_packaged_knowledge_base("coloreg", "0.1.0")
    service = TerminologyService(tmp_path / "registry.json")
    service.register_local(
        "coloreg", "0.1.0", input_dirs=[descriptor.installed_data_root()]
    )
    monkeypatch.setattr(packages, "get_terminology_service", lambda: service)
    package = load_module_kb("coloreg", version="0.1.0", service=service)
    name = next(iter(package.examination))
    client, _, _, _ = setup_cohorts
    data = definition()
    data["study_metadata"] = {
        "terminology_requirements": [{"module": "coloreg", "version": "0.1.0"}],
        "inclusion_criteria": [
            {
                "name": "Required examination",
                "concepts": [
                    {
                        "module": "coloreg",
                        "version": "0.1.0",
                        "kind": "examination",
                        "name": name,
                    }
                ],
            }
        ],
    }
    with pytest.warns(packages.PackageAuthoringWarning):
        response = client.post(BASE, data, format="json")
    assert response.status_code == 201, response.data
    download = client.get(f"{BASE}{response.data['id']}/definition/")
    parsed = parse_study_setup_yaml(download.content.decode())
    concept = parsed.cohorts[0].study_metadata.inclusion_criteria[0].concepts[0]
    assert (concept.module, concept.version, concept.name) == ("coloreg", "0.1.0", name)


@pytest.mark.parametrize("snapshot", [[], None, False, {"schema_version": "unknown"}])
def test_invalid_persisted_definition_snapshot_rejected(setup_cohorts, snapshot):
    _, user, _, _ = setup_cohorts
    with pytest.raises(ValidationError):
        StudyCohort.objects.create(
            created_by=user,
            name="Study",
            hypothesis="Why",
            filters={"limit": 100},
            definition_snapshot=snapshot,
        )


def test_saved_preview_uses_current_persisted_definition_and_scope(setup_cohorts):
    client, user, center, datasets = setup_cohorts
    first, _ = add_video(center, datasets[0])
    second, _ = add_video(center, datasets[1])
    saved = client.post(BASE, definition([datasets[0].pk]), format="json")
    assert saved.status_code == 201
    cohort = StudyCohort.objects.get(pk=saved.data["id"])
    forged = {
        **definition([datasets[1].pk]),
        "cohort_id": cohort.pk,
        "filters": {"has_video": False},
    }
    preview = client.post(f"{BASE}preview/", forged, format="json")
    assert preview.status_code == 200, preview.data
    assert [row["patient_examination_id"] for row in preview.data["cases"]] == [
        first.pk
    ]
    cohort.datasets.set([datasets[1]])
    preview = client.post(f"{BASE}preview/", forged, format="json")
    assert [row["patient_examination_id"] for row in preview.data["cases"]] == [
        second.pk
    ]
    cohort.filters = {"has_video": False}
    cohort.save()
    assert client.post(f"{BASE}preview/", forged, format="json").data["cases"] == []
    PortalUserInfo.objects.get(user=user).centers.clear()
    assert client.post(f"{BASE}preview/", forged, format="json").status_code == 403


@pytest.mark.parametrize("debug", [False, True])
def test_read_role_cannot_mutate_cohorts_and_debug_grants_no_role(
    setup_cohorts, settings, debug
):
    settings.DEBUG = debug
    client, user, _, _ = setup_cohorts
    saved = client.post(BASE, definition(), format="json")
    assert saved.status_code == 201
    user.groups.set([Group.objects.get_or_create(name="patient:read")[0]])
    assert client.get(BASE).status_code == 200
    assert client.post(BASE, definition(), format="json").status_code == 403
    assert (
        client.put(
            f"{BASE}{saved.data['id']}/", definition(), format="json"
        ).status_code
        == 403
    )
    assert client.delete(f"{BASE}{saved.data['id']}/").status_code == 403
    assert (
        client.post(f"{BASE}preview/", definition(), format="json").status_code == 200
    )
    user.groups.clear()
    assert (
        client.post(f"{BASE}preview/", definition(), format="json").status_code == 403
    )
    assert (
        client.get("/endoreg-api/media/studies/case-export/options/").status_code == 403
    )


@pytest.mark.parametrize(
    "method", ["welch_t_test", "paired_t_test", "linear_regression"]
)
def test_configured_inference_save_reload_yaml_and_execute(
    setup_cohorts, monkeypatch, method
):
    from uuid import uuid4

    from lx_dtypes.models.interface.KnowledgeBase import KnowledgeBase
    from lx_dtypes.utils.study_setup_yaml import parse_study_setup_yaml

    client, _, center, _ = setup_cohorts
    variables = ["x", "y", "z"]
    kb = KnowledgeBase.model_validate(
        {
            "config": {"name": "research", "version": "1.0.0"},
            "examination": {
                "cohort-examination": {
                    "name": "cohort-examination",
                    "findings": ["lesion"],
                }
            },
            "finding": {
                "lesion": {"name": "lesion", "classifications": variables + ["arm"]}
            },
            "classification": {
                **{
                    name: {"name": name, "classification_choices": [name]}
                    for name in variables
                },
                "arm": {"name": "arm", "classification_choices": ["a", "b"]},
            },
            "classification_choice": {
                **{
                    name: {"name": name, "classification_choice_descriptors": [name]}
                    for name in variables
                },
                "a": {"name": "a"},
                "b": {"name": "b"},
            },
            "classification_choice_descriptor": {
                name: {"name": name, "numeric_min": -100.0, "numeric_max": 100.0}
                for name in variables
            },
        }
    )
    monkeypatch.setattr(
        "lx_annotate.services.study_eligibility.load_registered_package",
        lambda module, *, version: kb,
    )
    datasets = []
    for i, (x, y, z) in enumerate(
        zip(
            [1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
            [2.0, 3.0, 7.0, 4.0, 8.0, 11.0],
            [2.0, 0.0, 1.0, 3.0, 0.0, 2.0],
            strict=True,
        )
    ):
        dataset = AIDataSet.objects.create(name=f"inference-{i}")
        datasets.append(dataset.pk)
        examination, _ = add_video(center, dataset)
        finding_id, group_id = str(uuid4()), str(uuid4())
        choices = [
            {
                "classification": "arm",
                "classification_choice": "a" if i < 3 else "b",
                "patient_finding_classifications": group_id,
            }
        ]
        for name, value in zip(variables, [x, y, z], strict=True):
            choice_id = str(uuid4())
            choices.append(
                {
                    "uuid": choice_id,
                    "classification": name,
                    "classification_choice": name,
                    "patient_finding_classifications": group_id,
                    "patient_finding_classification_choice_descriptors": [
                        {
                            "classification_choice_descriptor": name,
                            "descriptor_value": value,
                            "patient_finding_classification_choice": choice_id,
                        }
                    ],
                }
            )
        PatientExamination.objects.filter(pk=examination.pk).update(
            knowledge_base_module="research",
            knowledge_base_version="1.0.0",
            dtypes_record={
                "uuid": str(examination.uuid),
                "patient": str(examination.patient_id),
                "examination": "cohort-examination",
                "knowledge_base_module": "research",
                "knowledge_base_version": "1.0.0",
                "patient_findings": [
                    {
                        "uuid": finding_id,
                        "finding": "lesion",
                        "patient_examination": "cohort-examination",
                        "patient_finding_classifications": [
                            {
                                "uuid": group_id,
                                "patient_finding": finding_id,
                                "patient_finding_classification_choices": choices,
                            }
                        ],
                    }
                ],
            },
        )
    config = {"name": "configured", "method": method, "outcome": "y"}
    config.update(
        {"groups": ["a", "b"]}
        if method == "welch_t_test"
        else {"paired_variable": "x"}
        if method == "paired_t_test"
        else {"predictors": ["x", "z"]}
    )
    analysis = {
        "name": "numeric",
        "module": "research",
        "version": "1.0.0",
        "unit_finding": "lesion",
        "status": "ready",
        "groups": [
            {
                "name": arm,
                "rule": {
                    "predicates": [
                        {"classification": "arm", "operator": "eq", "value": arm}
                    ]
                },
            }
            for arm in ["a", "b"]
        ],
        "variables": [
            {"name": name, "classification": name, "descriptor": name}
            for name in variables
        ],
        "inference": [config],
    }
    analysis["endpoints"] = [
        {
            "name": name,
            "positive": {
                "predicates": [
                    {
                        "classification": name,
                        "descriptor": name,
                        "operator": "ge",
                        "value": 4.0,
                    }
                ]
            },
            "negative": {
                "predicates": [
                    {
                        "classification": name,
                        "descriptor": name,
                        "operator": "lt",
                        "value": 4.0,
                    }
                ]
            },
        }
        for name in ["x", "y"]
    ]
    analysis["categorical"] = [
        {
            "name": "binary",
            "method": "fisher_exact",
            "endpoint": "y",
            "groups": ["a", "b"],
            "design": "cohort",
        },
        {
            "name": "diagnostic",
            "method": "diagnostic_accuracy",
            "endpoint": "y",
            "reference": "x",
        },
    ]
    analysis["plots"] = {
        "labels": [
            {
                "name": "Image label",
                "source": "image_annotation",
                "reference": "cohort-label",
            },
            {
                "name": "Video label",
                "source": "video_annotation",
                "reference": "cohort-label",
            },
        ],
        "limit": 2,
    }
    data = definition(datasets)
    data["study_metadata"] = {
        "terminology_requirements": [{"module": "research", "version": "1.0.0"}],
        "analysis_definitions": [analysis],
    }
    saved = client.post(BASE, data, format="json")
    assert saved.status_code == 201, saved.data
    url = f"{BASE}{saved.data['id']}/"
    reloaded = client.get(url)
    assert (
        reloaded.data["study_metadata"]["analysis_definitions"][0]["inference"][0][
            "method"
        ]
        == method
    )
    parsed = parse_study_setup_yaml(client.get(f"{url}definition/").content.decode())
    assert (
        parsed.cohorts[0].study_metadata.analysis_definitions[0].inference[0].method
        == method
    )
    response = client.post(f"{url}statistics/", {}, format="json")
    assert response.status_code == 200, response.data
    plots = response.data["analyses"][0]["plots"]
    assert len(plots["points"]) == 2 and plots["total"] == 6 and plots["omitted"] == 4
    assert all(point["labels"][0]["state"] == "positive" for point in plots["points"])
    assert all(point["labels"][1]["state"] == "missing" for point in plots["points"])
    assert parsed.cohorts[0].study_metadata.analysis_definitions[0].plots.limit == 2
    validation = client.post(
        "/endoreg-api/media/studies/setup-import/",
        {"yaml": client.get(f"{url}definition/").content.decode(), "mode": "validate"},
        format="json",
    )
    assert validation.status_code == 200, validation.data
    categorical = response.data["analyses"][0]["categorical"]
    assert categorical[0]["table"] == [[1, 2], [3, 0]]
    assert categorical[1]["table"] == [[3, 1], [0, 2]]
    assert categorical[1]["estimates"][0]["value"] == 1.0
    assert (
        parsed.cohorts[0]
        .study_metadata.analysis_definitions[0]
        .categorical[1]
        .reference
        == "x"
    )
    assert (
        reloaded.data["study_metadata"]["analysis_definitions"][0]["categorical"]
        == parsed.cohorts[0]
        .study_metadata.analysis_definitions[0]
        .model_dump(mode="json")["categorical"]
    )
    result = response.data["analyses"][0]["inference"][0]
    assert result["method"] == method
    assert result["observations"] == 6
    assert result["missing_observations"] == 0
    if method == "welch_t_test":
        assert result["group_counts"] == [
            {"group": "a", "count": 3},
            {"group": "b", "count": 3},
        ]
    assert len(result["estimates"]) == (3 if method == "linear_regression" else 1)
    assert 0 <= result["estimates"][0]["p_value"] <= 1


def test_plot_annotation_evidence_is_scoped_and_missing_is_not_negative(setup_cohorts):
    from endoreg_db.models import LabelVideoSegment, LabelVideoSegmentState
    from lx_dtypes.models.contracts.study_analysis import StudyPlotConfiguration

    from lx_annotate.services.study_plot_labels import (
        study_plot_labels,
        validate_plot_labels,
    )

    _, _, center, datasets = setup_cohorts
    first, video = add_video(center, datasets[0])
    second, other = add_video(center, datasets[1])
    config = StudyPlotConfiguration.model_validate(
        {
            "labels": [
                {
                    "name": "image",
                    "source": "image_annotation",
                    "reference": "cohort-label",
                },
                {
                    "name": "video",
                    "source": "video_annotation",
                    "reference": "cohort-label",
                },
            ]
        }
    )
    cases = PatientExamination.objects.filter(pk__in=[first.pk, second.pk])
    ImageClassificationAnnotation.objects.filter(frame__video=video).update(value=False)
    result = study_plot_labels(cases, config, {video.pk})
    assert result == {str(first.uuid): {"image": "negative"}}
    segment = LabelVideoSegment.objects.create(
        video_file=video,
        label=Label.objects.get(name="cohort-label"),
        start_frame_number=0,
        end_frame_number=1,
    )
    # Segment creation invalidates publication evidence; model the subsequently
    # published processed generation before checking its annotation projection.
    update_media_state(video.state, changes={"processed_file_sha256": "a" * 64})
    assert "video" not in study_plot_labels(cases, config, {video.pk})[str(first.uuid)]
    LabelVideoSegmentState.objects.filter(origin=segment).update(is_validated=True)
    assert (
        study_plot_labels(cases, config, {video.pk})[str(first.uuid)]["video"]
        == "positive"
    )
    assert str(second.uuid) not in study_plot_labels(cases, config, {video.pk})
    assert (
        study_plot_labels(
            PatientExamination.objects.filter(pk=first.pk), config, {other.pk}
        )
        == {}
    )
    update_media_state(video.state, changes={"anonymization_validated": False})
    assert study_plot_labels(cases, config, {video.pk}) == {}
    config.labels[0].reference = "not-provisioned"
    with pytest.raises(ValueError, match="dataloader"):
        validate_plot_labels(config)
