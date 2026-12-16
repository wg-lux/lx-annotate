from __future__ import annotations

import pytest
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from endoreg_db.models.administration.center.center import Center
from endoreg_db.models.other.gender import Gender
from endoreg_db.models.other.study_table_import import StudyTableImport
from endoreg_db.services.studies.table_parser import parse_table_mapping
from rest_framework.test import APIClient

from lx_annotate.models.study_cohort import StudyCohort

pytestmark = pytest.mark.django_db

SPEC = """
schema_version: '1.0'
mapping_id: 9366490f-b799-41f5-b9dc-1cd899d9784b
name: Cohort table
knowledge_base:
  knowledge_base_module: dgvs_reporting
  knowledge_base_version: 0.1.0
row_id: id
first_name: first
last_name: last
dob: dob
gender: gender
examination_date: date
examination: {value: colonoscopy}
"""
CSV = b"id,first,last,dob,gender,date\none,Erika,Mustermann,1980-02-01,female,2026-01-10\n"
MAPPINGS = "/endoreg-api/media/studies/table-mappings/"
COHORTS = "/endoreg-api/media/studies/cohorts/"


@pytest.fixture(scope="module")
def table_references(django_db_setup, django_db_blocker, packaged_registry):
    """Share the projection across test savepoints, then roll back the module."""
    from django.db import transaction
    from endoreg_db.services.reference_data.clinical_projection import (
        import_clinical_package,
    )
    from lx_dtypes.packages import load_registered_package

    package = load_registered_package("dgvs_reporting", version="0.1.0")
    with django_db_blocker.unblock(), transaction.atomic():
        import_clinical_package(package)
        with django_db_blocker.block():
            yield
        transaction.set_rollback(True)


@pytest.fixture
def table_context(table_references, master_key, settings):
    from hashlib import sha256

    settings.DJANGO_SALT = sha256(b"deterministic study capture fixture").hexdigest()
    user = User.objects.create_user(username="table-import-owner", is_superuser=True)
    center = Center.objects.create(name="Table center")
    Gender.objects.get_or_create(name="female")
    cohort = StudyCohort.objects.create(
        created_by=user,
        name="Imported table",
        hypothesis="Test membership",
        filters={"limit": 100},
        study_metadata={
            "terminology_requirements": [
                {"module": "dgvs_reporting", "version": "0.1.0"}
            ]
        },
    )
    client = APIClient()
    client.force_authenticate(user)
    response = client.post(MAPPINGS, {"yaml": SPEC}, format="json")
    assert response.status_code == 201, response.data
    assert isinstance(response.data, dict)
    return client, user, center, cohort, response.data["id"]


def upload(
    client, cohort, center, mapping_id, mode="import", *, content=CSV, selection=None
):
    return client.post(
        f"{COHORTS}{cohort.pk}/table-import/",
        {
            "file": SimpleUploadedFile("table.csv", content, content_type="text/csv"),
            "mapping_id": mapping_id,
            "center_id": str(center.pk),
            "mode": mode,
            **(selection or {}),
        },
        format="multipart",
    )


def test_validate_import_replay_and_saved_cohort_preview(table_context):
    client, _, center, cohort, mapping_id = table_context
    validation = upload(client, cohort, center, mapping_id, "validate")
    assert validation.status_code == 200, validation.data
    assert not StudyTableImport.objects.exists()
    from endoreg_db.models.other.study_collection_entry import StudyCollectionEntry

    assert not StudyCollectionEntry.objects.exists()
    assert validation.data["patient_examination_ids"] == []
    assert validation.data["dataset_id"] is None
    assert not cohort.datasets.exists()
    assert cohort.imported_examinations.count() == 0
    first = upload(client, cohort, center, mapping_id)
    assert first.status_code == 200, first.data
    assert first.data["captured_collections"] == 1
    cohort.refresh_from_db()
    from endoreg_db.models.other.study_collection_entry import StudyCollectionEntry

    assert StudyCollectionEntry.objects.filter(cohort=cohort).count() == 1
    workbook = client.get(f"/endoreg-api/media/studies/{cohort.study.uuid}/ledger.xlsx")
    assert workbook.status_code == 200
    assert workbook["X-Export-Row-Count"] == "1"
    second = upload(client, cohort, center, mapping_id)
    assert second.status_code == 200, second.data
    assert second.data["replayed"] == 1
    assert StudyCollectionEntry.objects.filter(cohort=cohort).count() == 1
    assert cohort.imported_examinations.count() == 0
    assert cohort.datasets.get().examinations.count() == 1
    assert first.data["dataset_id"] == second.data["dataset_id"]
    preview = client.post(
        f"{COHORTS}preview/",
        {
            "cohort_id": cohort.pk,
            "name": cohort.name,
            "hypothesis": cohort.hypothesis,
            "filters": {},
            "dataset_ids": [first.data["dataset_id"]],
        },
        format="json",
    )
    assert preview.status_code == 200, preview.data
    assert len(preview.data["cases"]) == 1
    assert not preview.data["cases"][0]["videos"]
    assert "Erika" not in str(preview.data)


def test_mapping_and_cohort_owner_scope(table_context):
    client, _, center, cohort, mapping_id = table_context
    other = User.objects.create_user(username="table-other-owner", is_superuser=True)
    client.force_authenticate(other)
    assert client.get(MAPPINGS).data["mappings"] == []
    assert client.get(f"{MAPPINGS}{mapping_id}/").status_code == 404
    assert upload(client, cohort, center, mapping_id).status_code == 404
    preview = client.post(
        f"{COHORTS}preview/",
        {
            "cohort_id": cohort.pk,
            "name": "Forbidden",
            "hypothesis": "Forbidden",
        },
        format="json",
    )
    assert preview.status_code == 404


def test_template_creates_new_mapping_identity(table_context):
    client, _, _, _, _ = table_context
    first = parse_table_mapping(client.get(MAPPINGS).data["template"])
    second = parse_table_mapping(client.get(MAPPINGS).data["template"])
    assert first.mapping_id != second.mapping_id
    assert first.first_name.columns == ["Patient.Vorname"]


def test_writes_require_role_even_in_debug(table_context):
    client, user, center, cohort, mapping_id = table_context
    user.is_superuser = False
    user.save(update_fields=["is_superuser"])
    client.force_authenticate(user)
    assert upload(client, cohort, center, mapping_id).status_code == 403
    assert client.post(MAPPINGS, {"yaml": SPEC}, format="json").status_code == 403
    assert not StudyTableImport.objects.exists()


def test_invalid_upload_does_not_change_cohort(table_context):
    client, _, center, cohort, mapping_id = table_context
    response = client.post(
        f"{COHORTS}{cohort.pk}/table-import/",
        {
            "file": SimpleUploadedFile("table.csv", CSV.replace(b"Erika", b"")),
            "mapping_id": mapping_id,
            "center_id": str(center.pk),
            "mode": "import",
        },
        format="multipart",
    )
    assert response.status_code == 400
    assert response.data["row_number"] == 2
    assert "Mustermann" not in str(response.data)
    assert cohort.imported_examinations.count() == 0
    assert not StudyTableImport.objects.exists()


@pytest.mark.parametrize("suffix", ["csv", "xlsx", "xls"])
def test_corrupt_upload_returns_validation_response(table_context, suffix):
    client, _, center, cohort, mapping_id = table_context
    response = client.post(
        f"{COHORTS}{cohort.pk}/table-import/",
        {
            "file": SimpleUploadedFile(f"table.{suffix}", b'"unclosed'),
            "mapping_id": mapping_id,
            "center_id": str(center.pk),
            "mode": "import",
        },
        format="multipart",
    )
    assert response.status_code == 400
    assert not StudyTableImport.objects.exists()


def test_existing_cohort_capture_replays_and_reports_coverage(table_context):
    from endoreg_db.models.other.study_collection_entry import StudyCollectionEntry

    client, _, center, cohort, mapping_id = table_context
    response = upload(client, cohort, center, mapping_id)
    assert response.status_code == 200, response.data
    cohort.refresh_from_db()
    StudyCollectionEntry.objects.filter(cohort=cohort).delete()
    endpoint = f"{COHORTS}{cohort.pk}/capture/"
    coverage = client.get(endpoint)
    assert coverage.status_code == 200, coverage.data
    assert coverage.data == {
        "examinations": 1,
        "covered_examinations": 0,
        "missing_collections": 1,
        "study_uuid": None,
        "report_sources": None,
    }
    blocked = client.get(f"/endoreg-api/media/studies/{cohort.study.uuid}/ledger.xlsx")
    assert blocked.status_code == 409
    replay = client.post(endpoint, {}, format="json")
    assert replay.status_code == 200, replay.data
    assert replay.data["covered_examinations"] == 1
    assert replay.data["study_uuid"] == str(cohort.study.uuid)
    assert replay.data["report_sources"] == 0
    assert (
        client.get(
            f"/endoreg-api/media/studies/{cohort.study.uuid}/ledger.xlsx"
        ).status_code
        == 200
    )


def test_validate_and_import_reject_missing_snapshot_atomically(table_context):
    from endoreg_db.models.aidataset.aidataset import AIDataSet
    from endoreg_db.models.other.clinical_reference_import import (
        ClinicalReferenceImport,
    )
    from endoreg_db.models.other.study_collection_entry import StudyCollectionEntry

    client, _, center, cohort, mapping_id = table_context
    ClinicalReferenceImport.objects.all().delete()
    existing_datasets = set(AIDataSet.objects.values_list("pk", flat=True))
    for mode in ("validate", "import"):
        response = upload(client, cohort, center, mapping_id, mode)
        assert response.status_code == 409, response.data
        assert response.data["code"] == "clinical_reference_package_required"
        assert not StudyTableImport.objects.exists()
        assert not StudyCollectionEntry.objects.exists()
        assert set(AIDataSet.objects.values_list("pk", flat=True)) == existing_datasets
        assert not cohort.datasets.exists()


ASSISTANT_CSV = (
    "id;first;last;dob;sex;date;finding\n"
    "1;Erika;Mustermann;01.02.1980;w;10.01.2026;Polyp\n"
    "2;Max;Mustermann;03.04.1975;m;11.01.2026;\n"
    "3;Anna;Beispiel;05.06.1990;w;12.01.2026;Polyp\n"
).encode()


@pytest.mark.parametrize("extension", ["csv", "xlsx"])
def test_assistant_mapping_imports_patient_rows(table_context, extension):
    """The mapping assistant saves JSON; every patient row becomes an examination."""
    import json
    from datetime import date

    from endoreg_db.models.medical.patient.patient_examination import (
        PatientExamination,
    )
    from endoreg_db.models.medical.patient.patient_finding import PatientFinding

    client, _, center, cohort, _ = table_context
    Gender.objects.get_or_create(name="male")
    document = {
        "schema_version": "1.0",
        "mapping_id": "3c8f1e52-7d0a-4b5e-a2f1-6b9d0c4e8a77",
        "name": "Assistant patient rows",
        "knowledge_base": {
            "knowledge_base_module": "dgvs_reporting",
            "knowledge_base_version": "0.1.0",
        },
        "source": {"delimiter": ";", "encoding": "utf-8-sig", "header_row": 1},
        "row_id": {"columns": ["id"]},
        "first_name": {"columns": ["first"]},
        "last_name": {"columns": ["last"]},
        "dob": {"columns": ["dob"], "date_format": "%d.%m.%Y"},
        "examination_date": {"columns": ["date"], "date_format": "%d.%m.%Y"},
        "gender": {"columns": ["sex"], "values": {"m": "male", "w": "female"}},
        "examination": {"value": "colonoscopy"},
        "findings": {
            "finding_1": {
                "finding": {
                    "columns": ["finding"],
                    "values": {"Polyp": "colon_polyp"},
                    "required": False,
                },
                "classifications": {},
            }
        },
    }
    content = ASSISTANT_CSV
    if extension == "xlsx":
        import csv
        from io import BytesIO

        from openpyxl import Workbook

        workbook = Workbook()
        workbook.active.title = "Notes"
        sheet = workbook.create_sheet("Cases")
        sheet.append(["Synthetic migration"])
        for row in csv.reader(ASSISTANT_CSV.decode().splitlines(), delimiter=";"):
            sheet.append(row)
        stream = BytesIO()
        workbook.save(stream)
        workbook.close()
        content = stream.getvalue()
        document["source"] = {"sheet": "Cases", "header_row": 2}

    saved = client.post(
        MAPPINGS, {"yaml": json.dumps(document, indent=2)}, format="json"
    )
    assert saved.status_code == 201, saved.data

    def send(mode):
        return client.post(
            f"{COHORTS}{cohort.pk}/table-import/",
            {
                "file": SimpleUploadedFile(f"export.{extension}", content),
                "mapping_id": saved.data["id"],
                "center_id": str(center.pk),
                "mode": mode,
            },
            format="multipart",
        )

    validation = send("validate")
    assert validation.status_code == 200, validation.data
    assert validation.data["rows"] == 3
    assert not PatientExamination.objects.exists()

    imported = send("import")
    assert imported.status_code == 200, imported.data
    assert imported.data["created"] == 3
    examinations = PatientExamination.objects.filter(
        pk__in=imported.data["patient_examination_ids"]
    ).order_by("date_start")
    assert [item.date_start for item in examinations] == [
        date(2026, 1, 10),
        date(2026, 1, 11),
        date(2026, 1, 12),
    ]
    assert {
        item.examination.name if item.examination is not None else None
        for item in examinations
    } == {"colonoscopy"}
    assert [
        item.patient.gender.name if item.patient.gender is not None else None
        for item in examinations
    ] == [
        "female",
        "male",
        "female",
    ]
    assert (
        PatientFinding.objects.filter(
            patient_examination__in=examinations, finding__name="colon_polyp"
        ).count()
        == 2
    )
    assert cohort.datasets.get().examinations.count() == 3
    if extension == "xlsx":
        from lx_dtypes.study_exchange import study_exchange_from_xlsx

        cohort.refresh_from_db()
        download = client.get(
            f"/endoreg-api/media/studies/{cohort.study.uuid}/ledger.xlsx"
        )
        assert download.status_code == 200
        records = study_exchange_from_xlsx(download.content).collections
        assert len(records) == 3
        assert [
            f.finding for item in records for f in item.record.patient_findings
        ] == ["colon_polyp", "colon_polyp"]
        assert send("import").data["replayed"] == 3
    for response in (validation, imported):
        assert "Mustermann" not in str(response.data)


def test_missing_reference_package_is_actionable_and_rolls_back(table_context, caplog):
    from endoreg_db.models.other.clinical_reference_import import (
        ClinicalReferenceImport,
    )

    client, _, center, cohort, mapping_id = table_context
    ClinicalReferenceImport.objects.all().delete()
    with caplog.at_level("INFO"):
        response = upload(client, cohort, center, mapping_id, "validate")
    assert response.status_code == 409, response.data
    assert response.data["code"] == "clinical_reference_package_required"
    assert "dgvs_reporting@0.1.0" in response.data["detail"]
    assert "import_clinical_reference_data" in response.data["detail"]
    assert "study_table_import_rejected" in caplog.text
    assert "Mustermann" not in caplog.text + str(response.data)
    assert not StudyTableImport.objects.exists()
    assert not cohort.datasets.exists()


def test_import_rejects_mapping_outside_cohort_packages(table_context):
    client, _, center, cohort, mapping_id = table_context
    cohort.study_metadata = {
        "terminology_requirements": [{"module": "coloreg", "version": "0.3.0"}],
        "inclusion_criteria": [
            {
                "name": "resection",
                "concepts": [
                    {
                        "module": "coloreg",
                        "version": "0.3.0",
                        "kind": "finding",
                        "name": "coloreg_polyp_resection",
                    }
                ],
            }
        ],
    }
    cohort.save()
    for mode in ("validate", "import"):
        response = upload(client, cohort, center, mapping_id, mode)
        assert response.status_code == 409, response.data
        assert response.data["code"] == "cohort_package_mismatch"
    assert not cohort.datasets.exists()
    assert not StudyTableImport.objects.exists()


def test_cohort_template_and_missing_finding_eligibility_warning(table_context):
    client, _, center, cohort, mapping_id = table_context
    cohort.study_metadata["inclusion_criteria"] = [
        {
            "name": "Requires a polyp",
            "concepts": [
                {
                    "module": "dgvs_reporting",
                    "version": "0.1.0",
                    "kind": "finding",
                    "name": "colon_polyp",
                }
            ],
        }
    ]
    cohort.save()
    options = client.get(MAPPINGS, {"cohort_id": cohort.pk})
    assert options.status_code == 200, options.data
    template = parse_table_mapping(options.data["template"])
    assert template.knowledge_base.knowledge_base_module == "dgvs_reporting"
    assert template.knowledge_base.knowledge_base_version == "0.1.0"
    assert not template.findings
    response = upload(client, cohort, center, mapping_id, "validate")
    assert response.status_code == 200, response.data
    assert response.data["eligible_examinations"] == 0
    assert any("colon_polyp" in warning for warning in response.data["warnings"])
    assert not cohort.datasets.exists()
    assert not StudyTableImport.objects.exists()


def test_import_assigns_only_uploaded_receipts_on_shared_examination(table_context):
    client, _, center, cohort, mapping_id = table_context
    first = upload(client, cohort, center, mapping_id)
    assert first.status_code == 200, first.data
    second_content = CSV.replace(b"one,", b"two,")
    second = upload(client, cohort, center, mapping_id, content=second_content)
    assert second.status_code == 200, second.data
    assert (
        first.data["patient_examination_ids"] == second.data["patient_examination_ids"]
    )
    dataset_a = cohort.datasets.get(pk=first.data["dataset_id"])
    dataset_b = cohort.datasets.get(pk=second.data["dataset_id"])
    receipt_a = dataset_a.import_receipts.get()
    receipt_b = dataset_b.import_receipts.get()
    assert receipt_a.pk != receipt_b.pk

    # Simulate links produced by the old importer and inherited by a combined dataset.
    from importlib import import_module

    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor
    from endoreg_db.models import AIDataSet

    dataset_b.import_receipts.add(receipt_a)
    derived = AIDataSet.objects.create(
        owner=dataset_a.owner,
        name="Combined",
        dataset_type="clinical",
        ai_model_type=None,
    )
    derived.examinations.add(*dataset_b.examinations.all())
    derived.import_receipts.add(receipt_a, receipt_b)
    migration = import_module(
        "endoreg_db.migrations.0124_reconcile_study_import_receipts"
    )
    apps = (
        MigrationExecutor(connection)
        .loader.project_state(migration.Migration.dependencies)
        .apps
    )
    for _ in range(2):
        migration.reconcile_receipt_links(apps, connection.schema_editor())
    assert dataset_a.import_receipts.get() == receipt_a
    assert dataset_b.import_receipts.get() == receipt_b
    assert not derived.import_receipts.exists()
    assert derived.examinations.count() == 1
    assert StudyTableImport.objects.count() == 2
    replay = upload(client, cohort, center, mapping_id, content=second_content)
    assert replay.status_code == 200, replay.data
    assert replay.data["dataset_id"] == dataset_b.pk
    assert replay.data["replayed"] == 1
    assert dataset_b.import_receipts.get() == receipt_b


def test_multi_package_cohort_requires_selected_mapping_package(table_context):
    client, _, center, cohort, mapping_id = table_context
    alternative = {"module": "coloreg", "version": "0.3.0"}
    cohort.study_metadata["terminology_requirements"].append(alternative)
    cohort.save()
    options = client.get(MAPPINGS, {"cohort_id": cohort.pk})
    assert options.status_code == 200, options.data
    assert options.data["mappings"] == []
    options = client.get(MAPPINGS, {"cohort_id": cohort.pk, **alternative})
    assert options.status_code == 200, options.data
    assert options.data["mappings"] == []
    selection = {"module": "dgvs_reporting", "version": "0.1.0"}
    options = client.get(MAPPINGS, {"cohort_id": cohort.pk, **selection})
    assert options.status_code == 200, options.data
    assert [mapping["id"] for mapping in options.data["mappings"]] == [mapping_id]
    for invalid_selection in ({}, alternative, {"module": selection["module"]}):
        response = upload(
            client, cohort, center, mapping_id, selection=invalid_selection
        )
        assert response.status_code == 409, response.data
        assert response.data["code"] == "cohort_package_mismatch"
    assert not StudyTableImport.objects.exists()
    assert not cohort.datasets.exists()
    accepted = upload(client, cohort, center, mapping_id, selection=selection)
    assert accepted.status_code == 200, accepted.data


def test_import_count_matches_saved_date_filter(table_context):
    client, _, center, cohort, mapping_id = table_context
    cohort.filters = {"date_from": "2026-01-11"}
    cohort.save()
    for mode in ("validate", "import"):
        response = upload(client, cohort, center, mapping_id, mode)
        assert response.status_code == 200, response.data
        assert response.data["eligible_examinations"] == 0
        assert any("0 of 1" in warning for warning in response.data["warnings"])
    assert cohort.datasets.get().examinations.count() == 1
    preview = client.post(
        f"{COHORTS}preview/",
        {"cohort_id": cohort.pk, "name": cohort.name, "hypothesis": cohort.hypothesis},
        format="json",
    )
    assert preview.status_code == 200, preview.data
    assert preview.data["cases"] == []


def test_two_studies_capture_independent_reports_from_same_document(table_context):
    from django.core.files.base import ContentFile
    from endoreg_db.models import (
        PatientExamination,
        PortalUserInfo,
        RawPdfFile,
        SensitiveMeta,
        VideoFile,
    )
    from endoreg_db.services.cases.examination_revisions import (
        ExaminationRevisionConflict,
        capture_examination_revision,
    )
    from endoreg_db.services.reports.persistence import save_report_submission
    from lx_dtypes.models.contracts.examination_revision import (
        ExaminationEvidenceSelection,
        ExaminationRevisionCreate,
        ExaminationRevisionSnapshot,
    )
    from lx_dtypes.study_exchange import study_exchange_from_xlsx

    from tests.hub_payload_helpers import (
        hub_report_pdf_bytes,
        verify_hub_report_artifact,
    )
    from tests.media_state_helpers import create_report_state

    client, owner, center, import_cohort, mapping_id = table_context
    imported = upload(client, import_cohort, center, mapping_id)
    assert imported.status_code == 200, imported.data
    examination = PatientExamination.objects.get(
        pk=imported.data["patient_examination_ids"][0]
    )
    meta = SensitiveMeta.objects.get(pseudo_examination=examination)
    meta.mark_names_verified()
    meta.mark_dob_verified()
    document = RawPdfFile.objects.create(
        pdf_hash="b" * 64,
        patient=examination.patient,
        examination=examination,
        center=center,
        sensitive_meta=meta,
        state=create_report_state(
            anonymized=True, sensitive_meta_processed=True, anonymization_validated=True
        ),
    )
    document.processed_file.save(
        "annotation-source.pdf", ContentFile(hub_report_pdf_bytes("Study document"))
    )
    processed_sha256 = verify_hub_report_artifact(document)
    reports = {}
    for profession, findings in (
        ("physician", [{"finding": "colon_polyp"}]),
        ("medical_assistant", []),
    ):
        author = User.objects.create_user(username=f"study-author-{profession}")
        PortalUserInfo.objects.update_or_create(
            user=author,
            defaults={
                "annotation_profession": profession,
                "annotation_academic_titles": ["doctorate"]
                if profession == "medical_assistant"
                else [],
            },
        )
        report = save_report_submission(
            patient_examination_id=examination.pk,
            template_name="colonoscopy_training_basic",
            knowledge_base_module="dgvs_reporting",
            knowledge_base_version="0.1.0",
            findings=findings,
            user=author,
            source_document_ids=[document.pk],
        ).report
        # Study capture consumes finalized report fixtures. Report submission
        # tests exercise template validation and artifact rendering.
        report.mark_final(user=author)
        report.save()
        assert report.source_documents.get() == document
        reports[profession] = report

    physician_report = reports["physician"]
    for matches_identity in (True, False):
        video = VideoFile.objects.create(
            patient=examination.patient,
            examination=examination,
            center=center,
            sensitive_meta=document.sensitive_meta if matches_identity else None,
            raw_video_hash=("0" if matches_identity else "1") * 64,
            processed_video_hash=("a" if matches_identity else "c") * 64,
        )
        selection = ExaminationRevisionCreate(
            title="Combined evidence",
            patient_examination_id=examination.pk,
            selection=ExaminationEvidenceSelection(
                report_id=physician_report.pk,
                report_version=physician_report.version,
                video_id=video.pk,
            ),
        )
        if not matches_identity:
            with pytest.raises(ExaminationRevisionConflict, match="video"):
                capture_examination_revision(examination, selection)
            continue
        revision = capture_examination_revision(examination, selection)
        evidence = ExaminationRevisionSnapshot.model_validate(
            revision.snapshot
        ).evidence
        assert evidence.video_id == video.pk
        assert evidence.report_author_id == physician_report.updated_by_id
        assert evidence.report_author_profession == "physician"
        assert [
            (doc.document_uuid, doc.processed_sha256)
            for doc in evidence.report_documents
        ] == [(document.uuid, processed_sha256)]

    def histology_rule(choice):
        return {
            "predicates": [
                {
                    "classification": "histology_dignity_default",
                    "operator": "eq",
                    "value": choice,
                }
            ]
        }

    benign, malignant = (
        histology_rule("histology_dignity_benign"),
        histology_rule("histology_dignity_malign"),
    )
    analysis = {
        "name": "Histology of reported lesions",
        "status": "ready",
        "module": "dgvs_reporting",
        "version": "0.1.0",
        "unit_finding": "colon_polyp",
        "groups": [{"name": "Malignant", "rule": malignant}],
        "endpoints": [
            {"name": "Malignancy", "positive": malignant, "negative": benign}
        ],
    }
    for profession, report in reports.items():
        cohort = StudyCohort.objects.create(
            created_by=owner,
            name=f"Study for {profession}",
            hypothesis="Compare independent readings",
            filters=import_cohort.filters,
            study_metadata={
                **import_cohort.study_metadata,
                "preferred_report_profession": profession,
                "analysis_definitions": [analysis],
            },
        )
        cohort.datasets.add(imported.data["dataset_id"])
        response = client.post(f"{COHORTS}{cohort.pk}/capture/", {}, format="json")
        assert response.status_code == 200, response.data
        assert response.data["covered_examinations"] == 1
        cohort.refresh_from_db()
        assert cohort.study is not None
        assert response.data["study_uuid"] == str(cohort.study.uuid)
        assert response.data["report_sources"] == 1
        workbook = client.get(
            f"/endoreg-api/media/studies/{response.data['study_uuid']}/ledger.xlsx"
        )
        assert workbook.status_code == 200
        (collection,) = study_exchange_from_xlsx(workbook.content).collections
        assert collection.patient_examination_uuid == examination.uuid
        assert collection.report_source is not None
        assert collection.report_source.report_uuid == report.uuid
        assert collection.report_source.report_version == report.version
        assert collection.report_source.author_profession == profession
        assert collection.report_source.source_document_uuids == [document.uuid]
        assert (
            collection.report_source.author_academic_titles
            == report.author_academic_titles
        )
        stats = client.post(f"{COHORTS}{cohort.pk}/statistics/", {}, format="json")
        assert stats.status_code == 200, stats.data
        assert stats.data["analyses"][0]["total_units"] == len(
            collection.record.patient_findings
        )
        assert [item.finding for item in collection.record.patient_findings] == (
            ["colon_polyp"] if profession == "physician" else []
        )


def test_import_rolls_back_whole_table_when_existing_case_has_foreign_media(
    table_context,
):
    from django.contrib.auth.models import Group
    from endoreg_db.models import PatientExamination, PortalUserInfo, RawPdfFile
    from endoreg_db.models.other.study_collection_entry import StudyCollectionEntry

    client, user, center, cohort, mapping_id = table_context
    first = upload(client, cohort, center, mapping_id)
    assert first.status_code == 200, first.data
    examination = cohort.datasets.get().examinations.get()
    foreign = Center.objects.create(name="Referral center")
    RawPdfFile.objects.create(
        center=foreign, examination=examination, pdf_hash="a" * 64
    )
    user.is_superuser = False
    user.save(update_fields=["is_superuser"])
    user.groups.add(Group.objects.get_or_create(name="patient:write")[0])
    profile, _ = PortalUserInfo.objects.get_or_create(user=user)
    profile.centers.add(center)
    additional_row = (
        CSV.splitlines(keepends=True)[1]
        .replace(b"one,", b"two,")
        .replace(b"2026-01-10", b"2026-01-11")
    )
    content = CSV + additional_row

    for mode in ("validate", "import"):
        response = upload(client, cohort, center, mapping_id, mode, content=content)
        assert response.status_code == 403, response.data
        assert StudyTableImport.objects.count() == 1
        assert (
            PatientExamination.objects.filter(patient=examination.patient).count() == 1
        )
        assert cohort.datasets.count() == 1
        assert StudyCollectionEntry.objects.filter(cohort=cohort).count() == 1

    profile.centers.add(foreign)
    allowed = upload(client, cohort, center, mapping_id, content=content)
    assert allowed.status_code == 200, allowed.data
    assert (allowed.data["replayed"], allowed.data["created"]) == (1, 1)
