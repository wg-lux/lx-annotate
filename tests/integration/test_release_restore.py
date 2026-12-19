"""Rehearse a database-only restore between disposable PostgreSQL servers."""

from __future__ import annotations

import subprocess

import pytest
from django.core.management import call_command
from django.db import connection
from endoreg_db.models.other.study_collection_entry import StudyCollectionEntry
from endoreg_db.models.other.study_table_import import StudyTableImport
from endoreg_db.services.reference_data.clinical_projection import (
    import_clinical_package,
)
from lx_dtypes.packages import load_registered_package
from pytest_postgresql import factories

from tests.api.test_study_table_import import table_context as table_context
from tests.api.test_study_table_import import upload

restore_server = factories.postgresql_proc(host="127.0.0.1", port=None)


@pytest.fixture
def table_references(transactional_db, packaged_registry):
    # The normal module fixture holds an open savepoint invisible to pg_dump.
    import_clinical_package(load_registered_package("dgvs_reporting", version="0.1.0"))


def _endpoint(server, database):
    assert server.host in {"localhost", "127.0.0.1"}
    return [
        "-h",
        server.host,
        "-p",
        str(server.port),
        "-U",
        server.user,
        "-d",
        database,
    ]


@pytest.mark.integration
@pytest.mark.django_db(transaction=True)
def test_study_restore_restart_and_replay(
    table_context, postgresql_proc, restore_server, monkeypatch
):
    client, _, center, cohort, mapping = table_context
    result = upload(client, cohort, center, mapping)
    assert result.status_code == 200
    cohort.refresh_from_db()
    ledger = f"/endoreg-api/media/studies/{cohort.study.uuid}/ledger.xlsx"
    receipt = StudyTableImport.objects.values().get()
    entry = StudyCollectionEntry.objects.values().get()
    assert entry["patient_examination_id"] == receipt["patient_examination_id"]
    assert result.data["patient_examination_ids"] == [entry["patient_examination_id"]]

    source = connection.settings_dict
    assert str(postgresql_proc.port) == str(source["PORT"])
    assert restore_server.port != postgresql_proc.port
    dump = subprocess.check_output(
        ["pg_dump", "-Fc", *_endpoint(postgresql_proc, source["NAME"])], timeout=120
    )
    subprocess.run(
        ["pg_restore", "--single-transaction", *_endpoint(restore_server, "postgres")],
        input=dump,
        check=True,
        timeout=120,
    )
    restore_server.stop()
    restore_server.start()
    restore_server.wait_for_postgres()
    connection.close()
    with monkeypatch.context() as patch:
        patch.setitem(source, "HOST", restore_server.host)
        patch.setitem(source, "PORT", str(restore_server.port))
        patch.setitem(source, "NAME", "postgres")
        try:
            call_command("check_migration_compatibility")
            replay = upload(client, cohort, center, mapping)
            assert replay.status_code == 200
            assert replay.data["replayed"] == 1
            assert replay.data["dataset_id"] == result.data["dataset_id"]
            assert StudyTableImport.objects.values().get() == receipt
            assert StudyCollectionEntry.objects.values().get() == entry
            export = client.get(ledger)
            assert export.status_code == 200
            assert export["X-Export-Row-Count"] == "1"
        finally:
            connection.close()
