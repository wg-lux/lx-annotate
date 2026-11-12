from __future__ import annotations

from datetime import date
from functools import partial
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
import spacy
from django.contrib.auth.models import Group, User
from endoreg_db.models import (
    Center,
    Examination,
    Finding,
    Patient,
    PatientExamination,
    PatientFinding,
    PortalUserInfo,
    RawPdfFile,
    StudyReportTextExtraction,
)
from endoreg_db.models.medical.finding.finding_classification import (
    FindingClassification,
    FindingClassificationChoice,
)
from endoreg_db.models.state.raw_pdf import RawPdfState
from endoreg_db.services.reports import finding_extraction, text_finding_approval
from lx_dtypes.models.contracts.study_metadata import StudyMetadata
from rest_framework.test import APIClient

from lx_annotate.models import StudyCohort
from lx_annotate.services import study_text_extraction
from lx_annotate.services.study_eligibility import apply_study_eligibility

pytestmark = pytest.mark.django_db
BASE = "/endoreg-api/media/studies/cohorts/"
MODULE, VERSION = "research", "1.0.0"


@pytest.fixture
def text_study(master_key, monkeypatch):
    user = User.objects.create_user(username="text-study-owner")
    user.groups.add(Group.objects.get_or_create(name="patient:write")[0])
    center = Center.objects.create(name="text-study-center")
    PortalUserInfo.objects.create(user=user).centers.add(center)
    client = APIClient()
    client.force_authenticate(user)

    polyp = Finding.objects.create(name="text-polyp")
    diverticle = Finding.objects.create(name="text-diverticle")
    paris = FindingClassification.objects.create(name="text-paris")
    pedunculated = FindingClassificationChoice.objects.create(
        name="text-paris-ip",
        description="Pedunculated",
        subcategories={},
        numerical_descriptors={},
    )
    paris.choices.add(pedunculated)
    polyp.finding_classifications.add(paris)

    package = SimpleNamespace(
        get_examination=lambda name: name,
        get_finding=lambda name: {
            polyp.name: SimpleNamespace(
                classifications=[paris.name], name_de="Kolonpolyp"
            ),
            diverticle.name: SimpleNamespace(classifications=[], name_de=None),
        }[name],
        get_classification=lambda name: {
            paris.name: SimpleNamespace(classification_choices=[pedunculated.name])
        }[name],
        get_classification_choice=lambda name: {
            pedunculated.name: SimpleNamespace(name_de="gestielt (Ip)")
        }[name],
    )
    load = lambda module, *, version: package  # noqa: E731
    monkeypatch.setattr(
        "lx_annotate.services.study_eligibility.load_registered_package", load
    )
    monkeypatch.setattr(study_text_extraction, "load_registered_package", load)
    language = spacy.blank("de")
    language.add_pipe("sentencizer")
    monkeypatch.setattr(
        study_text_extraction,
        "extract_finding_mentions",
        partial(finding_extraction.extract_finding_mentions, nlp=language),
    )
    monkeypatch.setattr(
        study_text_extraction,
        "extract_classification_mentions",
        partial(finding_extraction.extract_classification_mentions, nlp=language),
    )
    ledger = Mock()
    monkeypatch.setattr(
        text_finding_approval,
        "persist_patient_examination_dtypes_record_from_ledger",
        ledger,
    )
    return SimpleNamespace(
        client=client,
        user=user,
        center=center,
        polyp=polyp,
        diverticle=diverticle,
        paris=paris,
        pedunculated=pedunculated,
        ledger=ledger,
    )


def metadata(env, *, pattern=("polyp",)):
    return {
        "terminology_requirements": [{"module": MODULE, "version": VERSION}],
        "inclusion_criteria": [
            {
                "name": "Lesion",
                "concepts": [
                    {
                        "module": MODULE,
                        "version": VERSION,
                        "kind": "finding",
                        "name": name,
                    }
                    for name in (env.polyp.name, env.diverticle.name)
                ],
            }
        ],
        "text_extraction": [
            {
                "module": MODULE,
                "version": VERSION,
                "finding": env.polyp.name,
                "presence": "present",
                "pattern": [{"LOWER": token} for token in pattern],
            },
            {
                "module": MODULE,
                "version": VERSION,
                "finding": env.diverticle.name,
                "presence": "absent",
                "pattern": [{"LOWER": "kein"}, {"LOWER": "divertikel"}],
            },
        ],
        "classification_text_extraction": [
            {
                "module": MODULE,
                "version": VERSION,
                "finding": env.polyp.name,
                "classification": env.paris.name,
                "choice": env.pedunculated.name,
                "pattern": [{"LOWER": "gestielt"}],
            }
        ],
    }


def save_cohort(env, study_metadata):
    response = env.client.post(
        BASE,
        {
            "name": "Text study",
            "hypothesis": "Report text supplies findings",
            "filters": {"limit": 100},
            "dataset_ids": [],
            "study_metadata": study_metadata,
        },
        format="json",
    )
    assert response.status_code == 201, response.data
    return StudyCohort.objects.get(pk=response.data["id"])


def linked_report(env, *, real=False, text="Polyp gestielt entfernt. Kein Divertikel."):
    patient = Patient.objects.create(
        first_name="Text",
        last_name="Study",
        center=env.center,
        is_real_person=real,
        patient_hash=f"text-study-{Patient.objects.count()}",
        dob=date(1960, 1, 1),
    )
    examination = Examination.objects.get_or_create(name="text-colonoscopy")[0]
    env.polyp.examinations.add(examination)
    env.diverticle.examinations.add(examination)
    case = PatientExamination.objects.create(
        patient=patient,
        examination=examination,
        date_start=date(2026, 1, 1),
        knowledge_base_module=MODULE,
        knowledge_base_version=VERSION,
    )
    report = RawPdfFile.objects.create(
        pdf_hash=f"{RawPdfFile.objects.count():064x}",
        anonymized_text=text,
        text="Patient Max Mustermann: " + text,
        examination=case,
        center=env.center,
        state=RawPdfState.objects.create(anonymization_validated=True),
    )
    return case, report


def run(env, cohort):
    return env.client.post(f"{BASE}{cohort.pk}/text-extraction/", format="json")


def suggestions(env, cohort):
    response = env.client.get(f"{BASE}{cohort.pk}/text-extraction/suggestions/")
    assert response.status_code == 200, response.data
    return response.data


def test_rules_require_cohort_declared_finding_and_valid_choice(text_study):
    data = metadata(text_study)
    data["classification_text_extraction"][0]["choice"] = "other-choice"
    response = text_study.client.post(
        BASE,
        {
            "name": "Invalid",
            "hypothesis": "Invalid choice",
            "dataset_ids": [],
            "study_metadata": data,
        },
        format="json",
    )
    assert response.status_code == 400
    assert not StudyCohort.objects.exists()


def test_extraction_reads_anonymized_text_of_pseudonymous_candidates_once(text_study):
    cohort = save_cohort(text_study, metadata(text_study))
    case, report = linked_report(text_study)
    real_case, _ = linked_report(text_study, real=True)
    cohort.imported_examinations.add(case, real_case)

    assert (
        text_study.client.post(
            f"{BASE}{cohort.pk}/text-extraction/", {"rules": []}, format="json"
        ).status_code
        == 400
    )
    first = run(text_study, cohort)
    assert first.status_code == 200, first.data
    assert first.data["candidate_report_count"] == 1
    assert first.data["extracted_report_count"] == 1
    second = run(text_study, cohort)
    assert second.data["extracted_report_count"] == 0
    assert second.data["unchanged_report_count"] == 1
    row = StudyReportTextExtraction.objects.get()
    assert row.report_id == report.pk

    rows = {row["finding"]: row for row in suggestions(text_study, cohort)}
    polyp = rows[text_study.polyp.name]
    assert polyp["presence"] == "present"
    assert polyp["title"] == "Kolonpolyp"
    assert polyp["evidence"] == ["Polyp"]
    assert [item["choice"] for item in polyp["classifications"]] == [
        text_study.pedunculated.name
    ]
    assert rows[text_study.diverticle.name]["presence"] == "absent"
    assert "Mustermann" not in str(rows)


def test_approval_rejects_forgery_then_records_provenance_and_eligibility(
    text_study,
):
    cohort = save_cohort(text_study, metadata(text_study))
    case, report = linked_report(text_study)
    cohort.imported_examinations.add(case)
    run(text_study, cohort)
    rows = {row["finding"]: row for row in suggestions(text_study, cohort)}
    polyp, diverticle = rows[text_study.polyp.name], rows[text_study.diverticle.name]
    url = f"{BASE}{cohort.pk}/text-extraction/approve/"

    def approve(instance, classifications=()):
        return text_study.client.post(
            url,
            {
                "report": report.pk,
                "instance": instance,
                "classifications": list(classifications),
            },
            format="json",
        )

    forged_choice = {"classification": text_study.paris.name, "choice": "other"}
    assert approve(polyp["instance"], [forged_choice]).status_code == 400
    assert approve(diverticle["instance"]).status_code == 400
    assert approve("00000000-0000-0000-0000-000000000000").status_code == 400
    assert (
        text_study.client.post(
            url,
            {"report": report.pk, "instance": polyp["instance"], "source": "manual"},
        ).status_code
        == 400
    )
    assert not PatientFinding.objects.exists()

    selected = {
        "classification": text_study.paris.name,
        "choice": text_study.pedunculated.name,
    }
    response = approve(polyp["instance"], [selected])
    assert response.status_code == 201, response.data
    finding = PatientFinding.objects.get()
    assert finding.source == PatientFinding.Source.REPORT_TEXT
    assert finding.source_report_id == report.pk
    assert finding.patient_examination_id == case.pk
    assert list(
        finding.classifications.filter(is_active=True).values_list(
            "classification_choice__name", flat=True
        )
    ) == [text_study.pedunculated.name]
    text_study.ledger.assert_called_once()
    assert approve(polyp["instance"], [selected]).status_code == 201
    assert PatientFinding.objects.count() == 1

    eligible = apply_study_eligibility(
        PatientExamination.objects.all(),
        StudyMetadata.model_validate(cohort.study_metadata),
    )
    assert list(eligible.values_list("pk", flat=True)) == [case.pk]
    assert {row["finding"]: row for row in suggestions(text_study, cohort)}[
        text_study.polyp.name
    ]["approved"]


def test_changed_definition_creates_new_evidence_and_keeps_instance(text_study):
    cohort = save_cohort(text_study, metadata(text_study))
    case, _ = linked_report(text_study)
    cohort.imported_examinations.add(case)
    run(text_study, cohort)
    before = {row["finding"]: row for row in suggestions(text_study, cohort)}
    updated = text_study.client.put(
        f"{BASE}{cohort.pk}/",
        {
            "name": "Text study",
            "hypothesis": "Report text supplies findings",
            "filters": {"limit": 100},
            "dataset_ids": [],
            "study_metadata": metadata(text_study, pattern=("polyp", "gestielt")),
        },
        format="json",
    )
    assert updated.status_code == 200, updated.data
    assert suggestions(text_study, cohort) == []
    assert run(text_study, cohort).data["extracted_report_count"] == 1
    assert StudyReportTextExtraction.objects.count() == 2
    after = {row["finding"]: row for row in suggestions(text_study, cohort)}
    assert after[text_study.polyp.name]["evidence"] == ["Polyp gestielt"]
    assert (
        after[text_study.polyp.name]["instance"]
        == before[text_study.polyp.name]["instance"]
    )


def test_other_users_and_read_role_cannot_run_or_approve(text_study):
    cohort = save_cohort(text_study, metadata(text_study))
    other = User.objects.create_user(username="text-study-other")
    other.groups.add(Group.objects.get_or_create(name="patient:write")[0])
    client = APIClient()
    client.force_authenticate(other)
    assert client.post(f"{BASE}{cohort.pk}/text-extraction/").status_code == 404
    reader = User.objects.create_user(username="text-study-reader")
    reader.groups.add(Group.objects.get_or_create(name="patient:read")[0])
    client.force_authenticate(reader)
    assert client.post(f"{BASE}{cohort.pk}/text-extraction/").status_code == 403


@pytest.mark.parametrize("endpoint", ["text-extraction", "text-extraction/approve"])
def test_unauthenticated_text_writes_are_rejected(text_study, endpoint):
    cohort = save_cohort(text_study, metadata(text_study))
    client = APIClient()
    response = client.post(f"{BASE}{cohort.pk}/{endpoint}/", {}, format="json")
    assert response.status_code in {401, 403}


def test_study_without_rules_or_unsaved_snapshot_is_refused(text_study):
    data = metadata(text_study)
    data["text_extraction"] = []
    data["classification_text_extraction"] = []
    cohort = save_cohort(text_study, data)
    case, _ = linked_report(text_study)
    cohort.imported_examinations.add(case)
    response = run(text_study, cohort)
    assert response.status_code == 400
    assert "no text extraction rules" in response.data["detail"]
    cohort.definition_snapshot = {}
    cohort.save(update_fields=["definition_snapshot"])
    assert "Save the study definition" in run(text_study, cohort).data["detail"]


def test_ledger_builder_tags_report_text_findings_only():
    from endoreg_db.integrations import lx_dtypes_host_models
    from lx_dtypes.django.api.findings_routes import (
        build_p_examination_payload_from_host_ledger,
    )

    examination = Examination.objects.create(name="ledger-tag-examination")
    finding = Finding.objects.create(name="ledger-tag-finding")
    finding.examinations.add(examination)
    patient = Patient.objects.create(
        first_name="Ledger", last_name="Tag", patient_hash="ledger-tag"
    )
    case = PatientExamination.objects.create(patient=patient, examination=examination)
    manual = PatientFinding.objects.create(patient_examination=case, finding=finding)
    derived = PatientFinding.objects.create(
        patient_examination=case,
        finding=finding,
        source=PatientFinding.Source.REPORT_TEXT,
    )
    payload = build_p_examination_payload_from_host_ledger(
        case,
        route_module_name="lx_knowledge_base",
        orm_models=lambda: dict(lx_dtypes_host_models.orm_models()),
        active_patient_findings_queryset=(
            lambda: lx_dtypes_host_models.active_patient_findings_queryset()
        ),
    )
    tags = {str(item.uuid): item.tags for item in payload.patient_findings}
    assert tags[str(manual.instance_id)] in ([], "")
    assert tags[str(derived.instance_id)] == ["source:report_text"]
