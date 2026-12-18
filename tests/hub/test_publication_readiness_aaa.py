from __future__ import annotations

import base64
import hashlib
from collections.abc import Iterator
from functools import partial
from pathlib import Path

import fitz
import pytest
from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from endoreg_db.models import Center, NetworkNode, RawPdfFile
from endoreg_db.models.state.anonymization import AnonymizationState
from endoreg_db.services.media.state import update_media_state
from endoreg_db.utils.file_operations import (
    atomic_write_file,
    safe_delete_field_file,
    safe_unlink_file,
)
from endoreg_db.utils.paths import get_runtime_paths

from lx_annotate.hub.hub_export_jobs import (
    mark_resources_for_hub_upload,
    retry_failed_outbound_job,
)
from lx_annotate.hub.hub_export_payloads import _validated_report_fields
from lx_annotate.hub.hub_export_state import (
    is_report_hub_export_eligible,
    report_hub_export_blocked_reason,
)
from lx_annotate.hub.storage_publication import (
    _validated_source,
    queue_report_storage_publication,
)
from lx_annotate.models import OutboundHubTransferJob, StorageArtifactPublication
from tests.hub_payload_helpers import (
    create_hub_sensitive_meta,
    verify_hub_report_artifact,
)
from tests.media_state_helpers import create_report_state

pytestmark = pytest.mark.django_db


@pytest.fixture
def reviewed_report(master_key: bytes) -> Iterator[RawPdfFile]:
    center = Center.objects.create(name="Publication AAA", center_key="publication-aaa")
    state = create_report_state(
        processing_started=True,
        sensitive_meta_processed=True,
        anonymized=True,
        anonymization_validated=True,
    )
    with fitz.open() as document:
        document.new_page().insert_text((72, 72), "Synthetic reviewed report")
        content = document.tobytes()
    report = RawPdfFile.objects.create(
        center=center,
        state=state,
        sensitive_meta=create_hub_sensitive_meta(center=center),
        pdf_hash=hashlib.sha256(content).hexdigest(),
        anonymized_text="Synthetic reviewed report",
        processed_file=ContentFile(content, name="publication-aaa.pdf"),
    )
    verify_hub_report_artifact(report)
    yield report
    safe_delete_field_file(report.processed_file)


@pytest.mark.parametrize("validated", [False, True])
@pytest.mark.parametrize("failed", [False, True])
def test_report_failure_overrides_validation_in_export_eligibility(
    reviewed_report: RawPdfFile,
    validated: bool,
    failed: bool,
) -> None:
    # Arrange: model a stale persisted validation flag after a processing failure.
    state = reviewed_report.state
    assert state is not None
    update_media_state(
        state,
        changes={"anonymization_validated": validated, "processing_error": failed},
    )

    # Act
    eligible = is_report_hub_export_eligible(reviewed_report)
    reason = report_hub_export_blocked_reason(reviewed_report)

    # Assert
    assert eligible is (validated and not failed)
    assert reason == ("" if validated and not failed else "not ready for export")
    if failed:
        assert state.anonymization_status is AnonymizationState.FAILED


@pytest.mark.parametrize("failed", [False, True])
def test_operator_marking_cannot_authorize_failed_report(
    reviewed_report: RawPdfFile,
    failed: bool,
    settings,
) -> None:
    # Arrange
    settings.LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE = False
    operator = User.objects.create_user(username="publication-reviewer")
    NetworkNode.objects.create(
        node_key="publication-site",
        display_name="Publication site",
        role=NetworkNode.Role.SITE_NODE,
        owning_center=reviewed_report.center,
    )
    hub = NetworkNode.objects.create(
        node_key="publication-hub",
        display_name="Publication hub",
        role=NetworkNode.Role.CENTRAL_HUB,
        owning_center=reviewed_report.center,
    )
    state = reviewed_report.state
    assert state is not None
    update_media_state(state, changes={"processing_error": failed})
    mark_report = partial(
        mark_resources_for_hub_upload,
        resource_refs=[{"resource_kind": "report", "id": reviewed_report.pk}],
        target_node=hub,
        marked_by=operator,
    )

    # Act
    if failed:
        with pytest.raises(ValueError, match="not eligible for hub export"):
            mark_report()
    else:
        mark_report()

    # Assert
    jobs = OutboundHubTransferJob.objects.filter(raw_pdf_file=reviewed_report)
    assert jobs.count() == (0 if failed else 1)
    if not failed:
        job = jobs.get()
        assert job.marked_by == operator
        assert job.local_status == OutboundHubTransferJob.LocalStatus.MARKED


def test_report_marking_rejects_replaced_content_with_stale_digest(
    reviewed_report: RawPdfFile,
    settings,
) -> None:
    # Arrange: replace managed content through storage, retaining its old approval proof.
    settings.LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE = False
    operator = User.objects.create_user(username="integrity-reviewer")
    NetworkNode.objects.create(
        node_key="integrity-site",
        display_name="Integrity site",
        role=NetworkNode.Role.SITE_NODE,
        owning_center=reviewed_report.center,
    )
    hub = NetworkNode.objects.create(
        node_key="integrity-hub",
        display_name="Integrity hub",
        role=NetworkNode.Role.CENTRAL_HUB,
        owning_center=reviewed_report.center,
    )
    storage = reviewed_report.processed_file.storage
    name = reviewed_report.processed_file.name
    with fitz.open() as document:
        document.new_page().insert_text((72, 72), "Synthetic replacement not reviewed")
        replacement = document.tobytes()
    safe_delete_field_file(reviewed_report.processed_file)
    assert storage.save(name, ContentFile(replacement)) == name
    assert reviewed_report.state is not None
    original_digest = reviewed_report.state.processed_file_sha256
    assert hashlib.sha256(replacement).hexdigest() != original_digest

    # Act
    with pytest.raises(ValueError, match="not eligible for hub export"):
        mark_resources_for_hub_upload(
            resource_refs=[{"resource_kind": "report", "id": reviewed_report.pk}],
            target_node=hub,
            marked_by=operator,
        )

    # Assert
    assert not OutboundHubTransferJob.objects.filter(
        raw_pdf_file=reviewed_report
    ).exists()
    reviewed_report.state.refresh_from_db()
    assert reviewed_report.state.processed_file_sha256 == original_digest


@pytest.mark.parametrize("changed", [False, True])
def test_report_retry_rechecks_content_without_changing_transfer_identity(
    reviewed_report: RawPdfFile,
    changed: bool,
    settings,
) -> None:
    # Arrange: create a real marked job, then simulate a failed delivery attempt.
    settings.LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE = False
    operator = User.objects.create_user(username="retry-reviewer")
    NetworkNode.objects.create(
        node_key="retry-site",
        display_name="Retry site",
        role=NetworkNode.Role.SITE_NODE,
        owning_center=reviewed_report.center,
    )
    hub = NetworkNode.objects.create(
        node_key="retry-hub",
        display_name="Retry hub",
        role=NetworkNode.Role.CENTRAL_HUB,
        owning_center=reviewed_report.center,
    )
    [job] = mark_resources_for_hub_upload(
        resource_refs=[{"resource_kind": "report", "id": reviewed_report.pk}],
        target_node=hub,
        marked_by=operator,
    )
    identity = job.transfer_key
    job.local_status = OutboundHubTransferJob.LocalStatus.FAILED
    job.save(update_fields=["local_status"])
    if changed:
        name = reviewed_report.processed_file.name
        storage = reviewed_report.processed_file.storage
        safe_delete_field_file(reviewed_report.processed_file)
        with fitz.open() as document:
            document.new_page().insert_text(
                (72, 72), "Synthetic replacement before retry"
            )
            replacement = document.tobytes()
        assert storage.save(name, ContentFile(replacement)) == name

    # Act
    if changed:
        with pytest.raises(ValueError, match="no longer eligible"):
            retry_failed_outbound_job(
                outbound_job_id=str(job.pk), requested_by=operator
            )
    else:
        retry_failed_outbound_job(outbound_job_id=str(job.pk), requested_by=operator)

    # Assert: retry must reuse the original ledger identity or remain failed.
    job.refresh_from_db()
    assert job.transfer_key == identity
    assert (
        OutboundHubTransferJob.objects.filter(raw_pdf_file=reviewed_report).count() == 1
    )
    assert job.local_status == (
        OutboundHubTransferJob.LocalStatus.FAILED
        if changed
        else OutboundHubTransferJob.LocalStatus.QUEUED
    )


def test_overview_readiness_does_not_rehash_processed_report(
    reviewed_report: RawPdfFile,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Arrange: polling has persisted proof; full rehash belongs to an action boundary.
    def unexpected_hash(*args: object, **kwargs: object) -> str:
        pytest.fail("Overview must not reread the complete processed report")

    monkeypatch.setattr(
        "endoreg_db.services.hub.outbound_export_readiness.get_file_hash",
        unexpected_hash,
    )

    # Act
    eligible = is_report_hub_export_eligible(reviewed_report)

    # Assert
    assert eligible is True


@pytest.mark.parametrize("error_type", [OSError, RuntimeError])
def test_fresh_report_integrity_check_rejects_unreadable_content(
    reviewed_report: RawPdfFile,
    monkeypatch: pytest.MonkeyPatch,
    error_type: type[Exception],
) -> None:
    # Arrange: inject a storage read failure at the adjacent I/O boundary.
    def unreadable(*args: object, **kwargs: object) -> str:
        raise error_type("processed report read failed")

    monkeypatch.setattr(
        "endoreg_db.services.hub.outbound_export_readiness.get_file_hash", unreadable
    )

    # Act
    reason = report_hub_export_blocked_reason(
        reviewed_report,
        verify_processed_media=True,
    )

    # Assert
    assert reason == "processed media unreadable"
    assert not OutboundHubTransferJob.objects.filter(
        raw_pdf_file=reviewed_report
    ).exists()


@pytest.mark.parametrize("failure", ["wrong_key", "missing_key", "tampered"])
def test_report_hash_rejects_invalid_ciphertext_without_plaintext_artifacts(
    reviewed_report: RawPdfFile,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    failure: str,
) -> None:
    path = Path(reviewed_report.processed_file.path)
    ciphertext = path.read_bytes()
    assert ciphertext.startswith(b"LXENC01\n")
    staging = get_runtime_paths().transcoding
    before = set(staging.rglob("*"))
    wrong_key_file = tmp_path / "wrong-master.key"

    try:
        with monkeypatch.context() as change:
            if failure == "tampered":
                atomic_write_file(
                    destination=path,
                    content=(ciphertext[:-1] + bytes([ciphertext[-1] ^ 1]),),
                )
            elif failure == "wrong_key":
                atomic_write_file(
                    destination=wrong_key_file,
                    content=(base64.urlsafe_b64encode(b"1" * 32),),
                    file_mode=0o600,
                )
                change.setenv("LX_ANNOTATE_MASTER_KEY_FILE", str(wrong_key_file))
            else:
                change.delenv("LX_ANNOTATE_MASTER_KEY_FILE")

            with pytest.raises(ValueError, match="cannot be read"):
                _validated_report_fields(reviewed_report)
            assert (
                report_hub_export_blocked_reason(
                    reviewed_report, verify_processed_media=True
                )
                == "processed media unreadable"
            )
    finally:
        safe_unlink_file(wrong_key_file, missing_ok=True)
        if failure == "tampered":
            atomic_write_file(destination=path, content=(ciphertext,))

    assert set(staging.rglob("*")) == before
    assert path.read_bytes() == ciphertext


@pytest.mark.parametrize("has_metadata", [False, True])
def test_storage_publication_inspects_approved_pdf_and_cleans_up(
    reviewed_report, has_metadata
):
    report = reviewed_report
    if has_metadata:
        with fitz.open() as doc:
            doc.new_page().insert_text((72, 72), "Reviewed")
            doc.set_metadata({"author": "SYNTHETIC_ID"})
            safe_delete_field_file(report.processed_file)
            report.processed_file.save("with-author.pdf", ContentFile(doc.tobytes()))
        update_media_state(report.state, changes={"processed_file_sha256": ""})
        verify_hub_report_artifact(report)
    pk = queue_report_storage_publication(report.state, dispatch=False)
    publication = StorageArtifactPublication.objects.get(pk=pk)
    staging = get_runtime_paths().transcoding
    before = set(staging.rglob("*"))
    if has_metadata:
        with (
            pytest.raises(ValueError, match="privacy inspection"),
            _validated_source(publication),
        ):
            pytest.fail("Unsafe PDF reached publication")
    else:
        with _validated_source(publication) as (source, *_):
            assert source.is_file()
    assert set(staging.rglob("*")) == before
