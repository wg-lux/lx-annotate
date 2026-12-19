from __future__ import annotations

from django.urls import include, path

from lx_annotate.views.administration import (
    administration_overview,
    center_scope_assignment,
    center_scope_users,
    storage_artifact_stream,
    storage_balance_work_cancel,
    storage_balancing_action,
    storage_operator_control,
    storage_placement_preview,
)
from lx_annotate.views.ai_dataset_splits import (
    dataset_split_plan_detail,
    dataset_split_plans,
)
from lx_annotate.views.anonymization_overview import (
    AnonymizationRejectionView,
    LifecycleAnonymizationOverviewView,
    LifecycleUploadJobDismissView,
    LifecycleUploadJobRetryView,
    lifecycle_upload_job_cancel,
)
from lx_annotate.views.anonymization_storage import anonymization_storage
from lx_annotate.views.application_settings import primary_annotation_settings_detail
from lx_annotate.views.dataset_lifecycle import (
    dataset_combine,
    dataset_deletion_preview,
    dataset_detail,
    dataset_split,
    datasets,
)
from lx_annotate.views.frame_annotation import BoundedDecodedFrameStreamView
from lx_annotate.views.full_export_import import (
    full_export_import_apply,
    full_export_import_chunk,
    full_export_import_create,
    full_export_import_discard,
    full_export_import_status,
    full_export_import_verify,
)
from lx_annotate.views.hub_export import (
    hub_export_cleanup_local_files,
    hub_export_inspect_recovery,
    hub_export_mark,
    hub_export_offload_eligible_videos,
    hub_export_overview,
    hub_export_preflight,
    hub_export_restart_cleanup,
    hub_export_retry,
    hub_export_unmark,
)
from lx_annotate.views.lx_ai_jobs import lx_ai_job
from lx_annotate.views.monitoring import monitoring_snapshot
from lx_annotate.views.quarantine import quarantine_overview
from lx_annotate.views.remote_machines import remote_machines
from lx_annotate.views.report_llm import (
    report_llm_chat,
    report_llm_generate,
    report_llm_models,
    report_llm_status,
)
from lx_annotate.views.storage_monitor import storage_monitor
from lx_annotate.views.study_cohorts import (
    dataset_study_cohorts,
    study_cohort_centers,
    study_cohort_definition,
    study_cohort_detail,
    study_cohort_preview,
    study_cohort_statistics,
    study_cohort_text_approval,
    study_cohort_text_extraction,
    study_cohort_text_suggestions,
    study_cohorts,
)
from lx_annotate.views.study_export import study_export_options, study_export_xlsx
from lx_annotate.views.study_ledger_exchange import (
    study_cohort_capture,
    study_ledger_import,
    study_ledger_options,
    study_ledger_xlsx,
)
from lx_annotate.views.study_setup_import import study_setup_import
from lx_annotate.views.study_table_import import study_table_import
from lx_annotate.views.study_transfer import study_hub_accept, study_hub_transfer
from lx_annotate.views.video_state_repair import VideoStateRepairView
from lx_annotate.views.video_transcode_jobs import VideoTranscodeJobsView

urlpatterns = [
    path(
        "settings/application/model_training/lx-ai/<int:center_id>/<uuid:job_id>/",
        lx_ai_job,
        name="lx-ai-job",
    ),
    path(
        "media/studies/cohorts/<int:cohort_id>/capture/",
        study_cohort_capture,
        name="study-cohort-capture",
    ),
    path("media/studies/setup-import/", study_setup_import, name="study-setup-import"),
    path("media/studies/datasets/", datasets, name="study-datasets"),
    path(
        "media/studies/datasets/combine/",
        dataset_combine,
        name="study-datasets-combine",
    ),
    path(
        "media/studies/datasets/<int:dataset_id>/",
        dataset_detail,
        name="study-dataset-detail",
    ),
    path(
        "media/studies/datasets/<int:dataset_id>/deletion-preview/",
        dataset_deletion_preview,
        name="study-dataset-deletion-preview",
    ),
    path(
        "media/studies/datasets/<int:dataset_id>/split/",
        dataset_split,
        name="study-dataset-split",
    ),
    path("media/storage-monitor/", storage_monitor, name="storage-monitor"),
    path(
        "media/studies/cohorts/centers/",
        study_cohort_centers,
        name="study-cohort-centers",
    ),
    path("media/studies/cohorts/", study_cohorts, name="study-cohorts"),
    path(
        "media/studies/cohorts/<int:cohort_id>/statistics/",
        study_cohort_statistics,
        name="study-cohort-statistics",
    ),
    path(
        "media/studies/cohorts/<int:cohort_id>/text-extraction/",
        study_cohort_text_extraction,
        name="study-cohort-text-extraction",
    ),
    path(
        "media/studies/cohorts/<int:cohort_id>/text-extraction/suggestions/",
        study_cohort_text_suggestions,
        name="study-cohort-text-suggestions",
    ),
    path(
        "media/studies/cohorts/<int:cohort_id>/text-extraction/approve/",
        study_cohort_text_approval,
        name="study-cohort-text-approval",
    ),
    path(
        "media/studies/cohorts/<int:cohort_id>/table-import/",
        study_table_import,
        name="study-table-import",
    ),
    path(
        "media/studies/cohorts/<int:cohort_id>/definition/",
        study_cohort_definition,
        name="study-cohort-definition",
    ),
    path(
        "media/studies/cohorts/preview/",
        study_cohort_preview,
        name="saved-study-cohort-preview",
    ),
    path(
        "media/studies/cohorts/<int:cohort_id>/",
        study_cohort_detail,
        name="study-cohort-detail",
    ),
    path(
        "settings/application/ai_datasets/<int:dataset_id>/study_cohorts/",
        dataset_study_cohorts,
        name="dataset-study-cohorts",
    ),
    path(
        "media/videos/transcode-jobs/",
        VideoTranscodeJobsView.as_view(),
        name="video-transcode-job-overview",
    ),
    path(
        "media/videos/<int:pk>/transcode-jobs/",
        VideoTranscodeJobsView.as_view(),
        name="video-transcode-jobs",
    ),
    path(
        "anonymization/upload-jobs/<uuid:job_id>/cancel/",
        lifecycle_upload_job_cancel,
        name="anonymization_upload_job_cancel",
    ),
    path(
        "anonymization/storage/",
        anonymization_storage,
        name="anonymization-storage",
    ),
    path(
        "settings/application/ai_datasets/<int:dataset_id>/split_plans/",
        dataset_split_plans,
        name="ai-dataset-split-plans",
    ),
    path(
        "settings/application/ai_datasets/<int:dataset_id>/split_plans/<int:plan_id>/",
        dataset_split_plan_detail,
        name="ai-dataset-split-plan-detail",
    ),
    path(
        "administration/monitoring/",
        monitoring_snapshot,
        name="administration-monitoring",
    ),
    path("reporting/llm/status/", report_llm_status, name="report-llm-status"),
    path("reporting/llm/chat/", report_llm_chat, name="report-llm-chat"),
    path("reporting/llm/models/", report_llm_models, name="report-llm-models"),
    path("reporting/llm/generate/", report_llm_generate, name="report-llm-generate"),
    path(
        "anonymization/upload-jobs/<uuid:job_id>/dismiss/",
        LifecycleUploadJobDismissView.as_view(),
        name="anonymization_upload_job_dismiss",
    ),
    path(
        "anonymization/rejections/<str:media_type>/<int:file_id>/",
        AnonymizationRejectionView.as_view(),
        name="anonymization_rejection",
    ),
    path(
        "anonymization/items/overview/",
        LifecycleAnonymizationOverviewView.as_view(),
        name="anonymization_items_overview",
    ),
    path(
        "anonymization/upload-jobs/<uuid:job_id>/retry/",
        LifecycleUploadJobRetryView.as_view(),
        name="anonymization_upload_job_retry",
    ),
    path(
        "runtime/videos/repair/",
        VideoStateRepairView.as_view(),
        name="runtime-video-state-repair-all",
    ),
    path(
        "runtime/videos/<int:pk>/repair/",
        VideoStateRepairView.as_view(),
        name="runtime-video-state-repair",
    ),
    path(
        "media/studies/hub-transfers/<uuid:transfer_id>/accept/",
        study_hub_accept,
        name="study-hub-accept",
    ),
    path(
        "media/studies/<uuid:study_id>/hub-transfer/",
        study_hub_transfer,
        name="study-hub-transfer",
    ),
    path(
        "media/studies/ledger/options/",
        study_ledger_options,
        name="study-ledger-options",
    ),
    path(
        "media/studies/ledger/import/", study_ledger_import, name="study-ledger-import"
    ),
    path(
        "media/full-export-imports/",
        full_export_import_create,
        name="full-export-import-create",
    ),
    path(
        "media/full-export-imports/<uuid:session_id>/",
        full_export_import_discard,
        name="full-export-import-discard",
    ),
    path(
        "media/full-export-imports/<uuid:session_id>/chunks/<int:index>/",
        full_export_import_chunk,
        name="full-export-import-chunk",
    ),
    path(
        "media/full-export-imports/<uuid:session_id>/verify/",
        full_export_import_verify,
        name="full-export-import-verify",
    ),
    path(
        "media/full-export-imports/<uuid:session_id>/apply/",
        full_export_import_apply,
        name="full-export-import-apply",
    ),
    path(
        "media/full-export-imports/<uuid:session_id>/status/",
        full_export_import_status,
        name="full-export-import-status",
    ),
    path(
        "media/studies/<uuid:study_uuid>/ledger.xlsx",
        study_ledger_xlsx,
        name="study-ledger-xlsx",
    ),
    path(
        "media/studies/case-export/options/",
        study_export_options,
        name="study-case-export-options",
    ),
    path(
        "media/studies/case-export.xlsx",
        study_export_xlsx,
        name="study-case-export-xlsx",
    ),
    path(
        "settings/application/",
        primary_annotation_settings_detail,
        name="primary-annotation-settings-detail",
    ),
    path(
        "media/videos/<int:video_id>/frames/<int:frame_number>/decoded-stream/",
        BoundedDecodedFrameStreamView.as_view(),
        name="bounded-decoded-frame-stream",
    ),
    path(
        "administration/overview/",
        administration_overview,
        name="administration-overview",
    ),
    path(
        "administration/center-scopes/",
        center_scope_users,
        name="center-scope-users",
    ),
    path(
        "administration/storage-balancing/actions/",
        storage_balancing_action,
        name="storage-balancing-action",
    ),
    path(
        "administration/storage-balancing/placement-preview/",
        storage_placement_preview,
        name="storage-placement-preview",
    ),
    path(
        "administration/storage-balancing/work-items/<uuid:work_item_id>/cancel/",
        storage_balance_work_cancel,
        name="storage-balance-work-cancel",
    ),
    path(
        "administration/storage-balancing/operator-controls/",
        storage_operator_control,
        name="storage-operator-control",
    ),
    path(
        "administration/storage-artifacts/<uuid:placement_id>/stream/",
        storage_artifact_stream,
        name="storage-artifact-stream",
    ),
    path(
        "administration/center-scopes/<int:user_id>/",
        center_scope_assignment,
        name="center-scope-assignment",
    ),
    path(
        "hub-export/videos/<int:video_id>/preflight/",
        hub_export_preflight,
        name="hub-export-preflight",
    ),
    path(
        "hub-export/videos/<int:video_id>/inspect-recovery/",
        hub_export_inspect_recovery,
        name="hub-export-inspect-recovery",
    ),
    path(
        "hub-export/videos/<int:video_id>/restart-cleanup/",
        hub_export_restart_cleanup,
        name="hub-export-restart-cleanup",
    ),
    path("hub-export/overview/", hub_export_overview, name="hub-export-overview"),
    path(
        "media/videos/hub-transfers/<uuid:outbound_job_id>/local-files/",
        hub_export_cleanup_local_files,
        name="hub-export-cleanup-local-files",
    ),
    path("hub-export/mark/", hub_export_mark, name="hub-export-mark"),
    path(
        "hub-export/offload-eligible-videos/",
        hub_export_offload_eligible_videos,
        name="hub-export-offload-eligible-videos",
    ),
    path("hub-export/unmark/", hub_export_unmark, name="hub-export-unmark"),
    path(
        "hub-export/jobs/<uuid:outbound_job_id>/retry/",
        hub_export_retry,
        name="hub-export-retry",
    ),
    path(
        "runtime/quarantine/",
        quarantine_overview,
        name="runtime-quarantine-overview",
    ),
    path("runtime/remote-machines/", remote_machines, name="runtime-remote-machines"),
    path("", include(("endoreg_db.urls", "endoreg_db"), namespace="api")),
]
