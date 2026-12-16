"""
Base Django settings.
"""

from __future__ import annotations

import json
import os
from importlib.util import find_spec
from logging import getLogger
from pathlib import Path
from typing import Any, cast

from django.db import models
from endoreg_db.config.env import (
    celery_audit_ledger_integrity_beat_enabled,
    celery_requires_secure_transport,
    celery_runtime_config_strict,
    env_bool,
    get_celery_audit_ledger_integrity_interval_seconds,
    get_ffmpeg_transcode_quality_mode,
    get_ffmpeg_transcode_timeout_seconds,
    get_hub_transfer_recipient_private_key_files,
    get_hub_transfer_require_root_owned_private_keys,
    get_model_training_job_mode,
    get_model_training_staging_root,
    watcher_celery_inline_fallback_enabled,
)
from endoreg_db.config.identity_hashing import load_identity_salt
from endoreg_db.utils.paths import get_runtime_paths
from kombu import Exchange, Queue

from lx_annotate.middleware.request_throttle import parse_request_throttle_directory
from lx_annotate.services.remote_machines import parse_remote_machines
from lx_annotate.settings.config import (
    load_config,
    load_runtime_environment,
    parse_study_peers,
)

logger = getLogger(__name__)


DJANGO_SALT = load_identity_salt()

# Share the deployed report-import provider contract and its existing defaults.
# Report drafting is a separate, explicit opt-in: patient-derived clinical data is
# sent to the model, and only a local/mTLS-protected Ollama server is supported.
REPORTING_LLM = {
    "drafting_enabled": os.getenv("REPORT_LLM_DRAFTING_ENABLED", "false").strip(),
    # JSON object of additional named Ollama servers, e.g. gc-02 behind mTLS.
    "servers": os.getenv("REPORT_LLM_SERVERS", "").strip(),
    "enabled": os.getenv("LLM_ENABLED", "true").strip(),
    "provider": os.getenv("LLM_PROVIDER", "ollama").strip().lower(),
    "model": os.getenv("LLM_MODEL", "lx-gemma4-e2b-json").strip(),
    "base_url": os.getenv("LLM_BASE_URL", "").strip(),
    "timeout": os.getenv("LLM_TIMEOUT", "120").strip(),
    "ca_file": os.getenv("LLM_CA_FILE", "").strip(),
    "client_cert_file": os.getenv("LLM_CLIENT_CERT_FILE", "").strip(),
    "client_key_file": os.getenv("LLM_CLIENT_KEY_FILE", "").strip(),
}

# Remote mode: LuxNix-rendered JSON list of VPN machines the browser may switch
# to. Selecting one navigates to that machine's own HTTPS origin and login.
try:
    LX_ANNOTATE_REMOTE_MACHINES = parse_remote_machines(
        os.getenv("LX_ANNOTATE_REMOTE_MACHINES", ""),
    )
except ValueError as _remote_machines_error:
    raise RuntimeError(str(_remote_machines_error)) from _remote_machines_error

LX_ANNOTATE_FRAME_DECODE_MAX_CONCURRENCY = max(
    1,
    int(os.getenv("LX_ANNOTATE_FRAME_DECODE_MAX_CONCURRENCY", "2")),
)
LX_ANNOTATE_FRAME_DECODE_RETRY_AFTER_SECONDS = max(
    1,
    int(os.getenv("LX_ANNOTATE_FRAME_DECODE_RETRY_AFTER_SECONDS", "1")),
)
# -----------------------------------------------------------------------------
# 1. PATH CONFIGURATION
# -----------------------------------------------------------------------------

# Go up 3 levels: settings_base.py -> settings -> lx_annotate -> REPO ROOT
REPO_ROOT = Path(__file__).resolve().parent.parent.parent
BASE_DIR = REPO_ROOT


_settings_module = os.getenv("DJANGO_SETTINGS_MODULE", "")
_is_dev_settings = _settings_module.endswith("settings_dev")
_env_path = load_runtime_environment(REPO_ROOT)
_runtime_paths = get_runtime_paths()
TERMINOLOGY_ROOT = _runtime_paths.terminology
LX_DTYPES_TERMINOLOGY_IMPORT_ROOT = Path(
    os.getenv("LX_DTYPES_TERMINOLOGY_IMPORT_ROOT") or TERMINOLOGY_ROOT
)
# LuxNix publishes the pinned file after Django setup. Verify bytes on use.
_vocabulary_path = os.getenv("LX_DTYPES_STUDY_VOCABULARY_PATH", "")
LX_DTYPES_STUDY_VOCABULARY_PATH = (
    Path(_vocabulary_path)
    if _vocabulary_path and not _settings_module.endswith("settings_test")
    else None
)


(
    LX_DTYPES_STUDY_PUBLICATION_SOURCE_NODE_KEY,
    LX_DTYPES_STUDY_PUBLICATION_TARGETS,
    LX_STUDY_VOCABULARY_PUBLISHERS,
) = parse_study_peers(
    os.getenv("LX_DTYPES_STUDY_PUBLICATION_SOURCE_NODE_KEY", ""),
    os.getenv("LX_DTYPES_STUDY_PUBLICATION_TARGETS", "{}"),
    os.getenv("LX_STUDY_VOCABULARY_PUBLISHERS", "[]"),
)
LX_DTYPES_STUDY_PUBLICATION_TRANSPORT = (
    "lx_annotate.hub.study_transfer.study_publication_transport"
)


def _registry_file(value: str, root: Path) -> Path | None:
    # lx-dtypes gives Django settings priority over the process environment.
    if not value.strip():
        return None
    path = Path(value.strip())
    if not path.is_absolute() or path.resolve() != path or root not in path.parents:
        raise ValueError(
            "LX_DTYPES_KB_REGISTRY must be a canonical file path below LX_RUNTIME_ROOT"
        )
    return path


# Never select the operator's registry in the isolated test environment.
LX_DTYPES_KB_REGISTRY = (
    None
    if _settings_module.endswith("settings_test")
    else _registry_file(
        os.getenv("LX_DTYPES_KB_REGISTRY", ""), _runtime_paths.runtime_root
    )
)
CONFIG_ROOT = _runtime_paths.runtime_root / "config"
PROTECTED_MEDIA_ROOT = _runtime_paths.storage
STREAMABLE_VIDEO_ROOT = _runtime_paths.streamable_videos_root
STREAMABLE_RAW_VIDEO_ROOT = _runtime_paths.streamable_videos_raw_media
STREAMABLE_PROCESSED_VIDEO_ROOT = _runtime_paths.streamable_videos_processed_media
PROTECTED_MEDIA_URL = os.getenv("NGINX_PROTECTED_MEDIA_URL", "/protected_media/")
_runtime_paths.ensure_directories()

# Optional: the AppConfig implementation defaults this to True.
TERMINOLOGY_AUTO_PROVISION = True


config = load_config(env_file=Path(_env_path))

# Local intake is independent of study activation and clinical fixture loading.
# An empty key permits legacy CENTER_NAME deployments to retain their identity.
LX_ANNOTATE_DEFAULT_CENTER = os.getenv("LX_ANNOTATE_DEFAULT_CENTER", "").strip()
CENTER_NAME = os.getenv("CENTER_NAME", "Local Center").strip() or "Local Center"


def _module_available(module_path: str) -> bool:
    try:
        return find_spec(module_path) is not None
    except Exception:
        return False


_default_lx_dtypes_host_models_module = "endoreg_db.models"
if _module_available("endoreg_db.integrations.lx_dtypes_host_models"):
    _default_lx_dtypes_host_models_module = (
        "endoreg_db.integrations.lx_dtypes_host_models"
    )

_configured_lx_dtypes_host_models_module = os.getenv("LX_DTYPES_HOST_MODELS_MODULE", "")
if _configured_lx_dtypes_host_models_module:
    if not _module_available(_configured_lx_dtypes_host_models_module):
        logger.warning(
            "Configured LX_DTYPES_HOST_MODELS_MODULE '%s' could not be resolved. "
            "Falling back to '%s'.",
            _configured_lx_dtypes_host_models_module,
            _default_lx_dtypes_host_models_module,
        )
        LX_DTYPES_HOST_MODELS_MODULE = _default_lx_dtypes_host_models_module
    else:
        LX_DTYPES_HOST_MODELS_MODULE = _configured_lx_dtypes_host_models_module
else:
    LX_DTYPES_HOST_MODELS_MODULE = _default_lx_dtypes_host_models_module

# --- DEBUG / LOG GUARD ---
SECRET_KEY = config.secret_key
SECRET_KEY_FALLBACKS = config.secret_key_fallbacks

# Fallback Logic
if not SECRET_KEY:
    if _is_dev_settings or os.getenv("DJANGO_DEBUG", "").lower() in {
        "1",
        "true",
        "yes",
    }:
        SECRET_KEY = "django-insecure-dev-only-change-me-000000000000"
    else:
        raise RuntimeError(
            "DJANGO_SECRET_KEY is missing. Set DJANGO_SECRET_KEY or "
            "DJANGO_SECRET_KEY_FILE in the environment or .env file.",
        )

DEBUG = config.debug
ALLOWED_HOSTS = config.allowed_hosts
ENDOREG_DEPLOYMENT_ROLE_VALUES = (
    "standalone",
    "site_node",
    "central_hub",
)
_deployment_role_raw = (
    str(os.getenv("ENDOREG_DEPLOYMENT_ROLE", "") or "").strip().lower()
)
if _deployment_role_raw and _deployment_role_raw not in ENDOREG_DEPLOYMENT_ROLE_VALUES:
    raise RuntimeError(
        "ENDOREG_DEPLOYMENT_ROLE must be one of: "
        f"{', '.join(ENDOREG_DEPLOYMENT_ROLE_VALUES)}",
    )
if _deployment_role_raw:
    ENDOREG_DEPLOYMENT_ROLE = _deployment_role_raw
else:
    ENDOREG_DEPLOYMENT_ROLE = "standalone"
# When required, media uploads are accepted only through the hub intake gateway.
ENDOREG_HUB_GATEWAY_REQUIRED = env_bool("ENDOREG_HUB_GATEWAY_REQUIRED", False)
ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS = os.getenv(
    "ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS",
    "0",
).strip().lower() in {"1", "true", "yes", "on"}
ENDOREG_ENABLE_STORAGE_BALANCING = os.getenv(
    "ENDOREG_ENABLE_STORAGE_BALANCING",
    "0",
).strip().lower() in {"1", "true", "yes", "on"}
HUB_STORAGE_POLICY_VERSION = str(
    os.getenv("HUB_STORAGE_POLICY_VERSION", "") or "",
).strip()
HUB_STORAGE_TELEMETRY_MAX_AGE_SECONDS = int(
    str(os.getenv("HUB_STORAGE_TELEMETRY_MAX_AGE_SECONDS", "0") or "0").strip(),
)
ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT = os.getenv(
    "ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT",
    "1",
).strip().lower() in {"1", "true", "yes", "on"}
ENDOREG_HUB_TRANSFER_REQUIRE_MTLS = os.getenv(
    "ENDOREG_HUB_TRANSFER_REQUIRE_MTLS",
    "1" if ENDOREG_DEPLOYMENT_ROLE == "central_hub" else "0",
).strip().lower() in {"1", "true", "yes", "on"}
ENDOREG_HUB_TRANSFER_MTLS_META_KEY = str(
    os.getenv("ENDOREG_HUB_TRANSFER_MTLS_META_KEY", "") or "",
).strip()
ENDOREG_HUB_TRANSFER_MTLS_META_VALUE = str(
    os.getenv("ENDOREG_HUB_TRANSFER_MTLS_META_VALUE", "") or "",
).strip()
ENDOREG_HUB_TRANSFER_MAX_UPLOAD_BYTES = max(
    int(os.getenv("ENDOREG_HUB_TRANSFER_MAX_UPLOAD_BYTES", str(50 * 1024**3))),
    1,
)
ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES: tuple[Path, ...] = (
    get_hub_transfer_recipient_private_key_files()
)
ENDOREG_HUB_TRANSFER_REQUIRE_ROOT_OWNED_PRIVATE_KEYS = (
    get_hub_transfer_require_root_owned_private_keys()
)
LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE = os.getenv(
    "LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE",
    "0",
).strip().lower() in {"1", "true", "yes", "on"}
LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS = os.getenv(
    "LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS",
    "1",
).strip().lower() in {"1", "true", "yes", "on"}
LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE = str(
    os.getenv("LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE", "") or "",
).strip()
LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE = str(
    os.getenv("LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE", "") or "",
).strip()
LX_ANNOTATE_HUB_EXPORT_CA_FILE = str(
    os.getenv("LX_ANNOTATE_HUB_EXPORT_CA_FILE", "") or "",
).strip()
LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE = str(
    os.getenv("LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE", "") or "",
).strip()
LX_ANNOTATE_HUB_EXPORT_ENVELOPE_STAGING_DIR = str(
    os.getenv(
        "LX_ANNOTATE_HUB_EXPORT_ENVELOPE_STAGING_DIR",
        str(_runtime_paths.runtime_root / "hub-export-envelopes"),
    )
    or "",
).strip()
LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS = int(
    os.getenv("LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS", "21600"),
)
if LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS <= 0:
    raise RuntimeError(
        "LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS must be positive.",
    )
LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS = max(
    int(os.getenv("LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS", "25200")),
    60,
)
if (
    LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS
    <= LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS
):
    raise RuntimeError(
        "LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS must exceed "
        "LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS.",
    )
LX_ANNOTATE_HUB_EXPORT_MAX_RETRIES = max(
    int(os.getenv("LX_ANNOTATE_HUB_EXPORT_MAX_RETRIES", "5")),
    0,
)
LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY = str(
    os.getenv(
        "LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY",
        "eligible_after_verified_apply",
    )
    or "eligible_after_verified_apply",
).strip()
CELERY_BROKER_URL = config.celery_broker_url.strip()
# endoreg_db system checks read these gates from Django settings only. Both
# default to enabled for central hubs and to disabled for other roles.
CELERY_RUNTIME_CONFIG_STRICT = celery_runtime_config_strict(
    deployment_role=ENDOREG_DEPLOYMENT_ROLE,
)
CELERY_REQUIRE_SECURE_TRANSPORT = celery_requires_secure_transport(
    deployment_role=ENDOREG_DEPLOYMENT_ROLE,
)
WATCHER_CELERY_INLINE_FALLBACK_ENABLED = watcher_celery_inline_fallback_enabled()
CELERY_RESULT_BACKEND = None
CELERY_TASK_IGNORE_RESULT = True
_CELERY_MINIMUM_VISIBILITY_TIMEOUT_SECONDS = max(
    60 * 60 * 24,
    get_ffmpeg_transcode_timeout_seconds(),
) + (60 * 60)
try:
    CELERY_VISIBILITY_TIMEOUT = int(
        os.getenv("CELERY_VISIBILITY_TIMEOUT_SECONDS", str(60 * 60 * 25)),
    )
except (TypeError, ValueError) as error:
    raise RuntimeError(
        "CELERY_VISIBILITY_TIMEOUT_SECONDS must be an integer number of seconds.",
    ) from error
if CELERY_VISIBILITY_TIMEOUT < _CELERY_MINIMUM_VISIBILITY_TIMEOUT_SECONDS:
    raise RuntimeError(
        "CELERY_VISIBILITY_TIMEOUT_SECONDS must be at least one hour longer "
        "than the longest late-ack task or FFmpeg execution window "
        f"({_CELERY_MINIMUM_VISIBILITY_TIMEOUT_SECONDS} seconds).",
    )
CELERY_BROKER_TRANSPORT_OPTIONS = {
    "visibility_timeout": CELERY_VISIBILITY_TIMEOUT,
}
CELERY_RESULT_BACKEND_TRANSPORT_OPTIONS = {
    "visibility_timeout": CELERY_VISIBILITY_TIMEOUT,
}
_celery_default_queue = os.getenv(
    "CELERY_TASK_DEFAULT_QUEUE",
    os.getenv("CELERY_DEFAULT_QUEUE", "default"),
)
CELERY_TASK_DEFAULT_QUEUE = str(_celery_default_queue or "").strip() or "default"
CELERY_PIPELINE_QUEUE = (
    str(os.getenv("CELERY_PIPELINE_QUEUE", "pipeline") or "").strip() or "pipeline"
)
CELERY_FRAME_EXTRACTION_QUEUE = (
    str(os.getenv("CELERY_FRAME_EXTRACTION_QUEUE", "frame_extraction") or "").strip()
    or "frame_extraction"
)
CELERY_FFMPEG_MEDIA_QUEUE = (
    str(os.getenv("CELERY_FFMPEG_MEDIA_QUEUE", "ffmpeg_media") or "").strip()
    or "ffmpeg_media"
)
CELERY_INFERENCE_QUEUE = (
    str(os.getenv("CELERY_INFERENCE_QUEUE", "inference") or "").strip() or "inference"
)
CELERY_TRAINING_QUEUE = (
    str(os.getenv("CELERY_TRAINING_QUEUE", "model_training") or "").strip()
    or "model_training"
)
CELERY_LLM_INFERENCE_QUEUE = (
    str(os.getenv("CELERY_LLM_INFERENCE_QUEUE", "llm_inference") or "").strip()
    or "llm_inference"
)
CELERY_MAINTENANCE_QUEUE = (
    str(os.getenv("CELERY_MAINTENANCE_QUEUE", "maintenance") or "").strip()
    or "maintenance"
)
CELERY_HUB_TRANSFER_QUEUE = (
    str(os.getenv("CELERY_HUB_TRANSFER_QUEUE", "hub_transfer") or "").strip()
    or "hub_transfer"
)
# Only site maintenance workers need the dedicated broker identity.
LX_ATOMIC_TIMELINE_AUDIT = {"0": False, "1": True}[
    os.getenv("LX_ATOMIC_TIMELINE_AUDIT", "0")
]
LX_ATOMIC_BROKER = {
    key: os.getenv(f"LX_ATOMIC_{key.upper()}", "").strip()
    for key in ("host", "port", "ca", "cert", "key")
}
CELERY_TASK_CREATE_MISSING_QUEUES = False
CELERY_TASK_QUEUES = tuple(
    Queue(queue_name, Exchange(queue_name), routing_key=queue_name)
    for queue_name in (
        CELERY_TASK_DEFAULT_QUEUE,
        CELERY_PIPELINE_QUEUE,
        CELERY_FRAME_EXTRACTION_QUEUE,
        CELERY_FFMPEG_MEDIA_QUEUE,
        CELERY_INFERENCE_QUEUE,
        CELERY_TRAINING_QUEUE,
        CELERY_LLM_INFERENCE_QUEUE,
        CELERY_MAINTENANCE_QUEUE,
        CELERY_HUB_TRANSFER_QUEUE,
    )
)
CELERY_TASK_ROUTES = {
    "lx_annotate.audit_timeline_sample": {
        "queue": CELERY_MAINTENANCE_QUEUE,
        "routing_key": CELERY_MAINTENANCE_QUEUE,
    },
    "lx_annotate.dispatch_video_timeline_backfills": {
        "queue": CELERY_MAINTENANCE_QUEUE,
        "routing_key": CELERY_MAINTENANCE_QUEUE,
    },
    "lx_annotate.backfill_video_timeline": {
        "queue": CELERY_FFMPEG_MEDIA_QUEUE,
        "routing_key": CELERY_FFMPEG_MEDIA_QUEUE,
    },
    "lx_annotate.full_export_import": {
        "queue": CELERY_FFMPEG_MEDIA_QUEUE,
        "routing_key": CELERY_FFMPEG_MEDIA_QUEUE,
    },
    "endoreg_db.tasks.video_hls_materialization": {
        "queue": CELERY_FFMPEG_MEDIA_QUEUE,
        "routing_key": CELERY_FFMPEG_MEDIA_QUEUE,
    },
    "endoreg_db.video_upload_import": {
        "queue": CELERY_FFMPEG_MEDIA_QUEUE,
        "routing_key": CELERY_FFMPEG_MEDIA_QUEUE,
    },
    "endoreg_db.video_reimport": {
        "queue": CELERY_FFMPEG_MEDIA_QUEUE,
        "routing_key": CELERY_FFMPEG_MEDIA_QUEUE,
    },
    "endoreg_db.video_post_validation_rebuild": {
        "queue": CELERY_FFMPEG_MEDIA_QUEUE,
        "routing_key": CELERY_FFMPEG_MEDIA_QUEUE,
    },
    "endoreg_db.frame_extraction_request": {
        "queue": CELERY_FRAME_EXTRACTION_QUEUE,
        "routing_key": CELERY_FRAME_EXTRACTION_QUEUE,
    },
    "endoreg_db.video_temporal_inference": {
        "queue": CELERY_INFERENCE_QUEUE,
        "routing_key": CELERY_INFERENCE_QUEUE,
    },
    "endoreg_db.model_training": {
        "queue": CELERY_TRAINING_QUEUE,
        "routing_key": CELERY_TRAINING_QUEUE,
    },
    "endoreg_db.report_llm_reimport": {
        "queue": CELERY_LLM_INFERENCE_QUEUE,
        "routing_key": CELERY_LLM_INFERENCE_QUEUE,
    },
    "endoreg_db.report_llm_import": {
        "queue": CELERY_LLM_INFERENCE_QUEUE,
        "routing_key": CELERY_LLM_INFERENCE_QUEUE,
    },
    "endoreg_db.process_upload_job": {
        "queue": CELERY_PIPELINE_QUEUE,
        "routing_key": CELERY_PIPELINE_QUEUE,
    },
    "endoreg_db.refresh_audit_ledger_integrity_status": {
        "queue": CELERY_MAINTENANCE_QUEUE,
        "routing_key": CELERY_MAINTENANCE_QUEUE,
    },
    "endoreg_db.retry_due_model_training_runs": {
        "queue": CELERY_MAINTENANCE_QUEUE,
        "routing_key": CELERY_MAINTENANCE_QUEUE,
    },
    "endoreg_db.retry_due_upload_jobs": {
        "queue": CELERY_MAINTENANCE_QUEUE,
        "routing_key": CELERY_MAINTENANCE_QUEUE,
    },
    "endoreg_db.cleanup_media_sources": {
        "queue": CELERY_MAINTENANCE_QUEUE,
        "routing_key": CELERY_MAINTENANCE_QUEUE,
    },
    "lx_annotate.run_outbound_hub_transfer_job": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.stage_ready_video_for_hub_transfer": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.reap_verified_local_processed_videos": {
        "queue": CELERY_MAINTENANCE_QUEUE,
        "routing_key": CELERY_MAINTENANCE_QUEUE,
    },
    "lx_annotate.reconcile_outbound_hub_transfer_job": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.recover_stale_outbound_hub_transfer_jobs": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.execute_storage_balance_work_item": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.reconcile_storage_balancing": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.recover_storage_balance_work_items": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.dispatch_storage_operator_control_receipt": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.dispatch_pending_storage_operator_controls": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.ingest_processed_storage_artifact": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.publish_storage_artifact": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.dispatch_pending_storage_publications": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.execute_storage_rotation_cleanup": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.reconcile_storage_rotation_cleanup": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.sync_storage_node_telemetry": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.reconcile_storage_inventories": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.expire_storage_reservations": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.cleanup_retired_storage_envelope": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
    "lx_annotate.reconcile_retired_storage_envelopes": {
        "queue": CELERY_HUB_TRANSFER_QUEUE,
        "routing_key": CELERY_HUB_TRANSFER_QUEUE,
    },
}
CELERY_BEAT_SCHEDULE = {
    "backfill-video-timelines": {
        "task": "lx_annotate.dispatch_video_timeline_backfills",
        "schedule": 900.0,
        "options": {
            "queue": CELERY_MAINTENANCE_QUEUE,
            "routing_key": CELERY_MAINTENANCE_QUEUE,
            "expires": 850,
        },
    },
    "cleanup-media-sources": {
        "task": "endoreg_db.cleanup_media_sources",
        "schedule": 900.0,
        "options": {
            "queue": CELERY_MAINTENANCE_QUEUE,
            "routing_key": CELERY_MAINTENANCE_QUEUE,
            "expires": 850,
        },
    },
}
for _job in ("upload_jobs", "model_training_runs"):
    _task = f"endoreg_db.retry_due_{_job}"
    CELERY_BEAT_SCHEDULE[f"retry-due-{_job.replace('_', '-')}"] = {
        "task": _task,
        "schedule": 60.0,
        "options": {**CELERY_TASK_ROUTES[_task], "expires": 55},
    }
if celery_audit_ledger_integrity_beat_enabled():
    _audit_interval = get_celery_audit_ledger_integrity_interval_seconds()
    _audit_task = "endoreg_db.refresh_audit_ledger_integrity_status"
    CELERY_BEAT_SCHEDULE["audit-ledger-integrity-refresh"] = {
        "task": _audit_task,
        "schedule": _audit_interval,
        "options": {**CELERY_TASK_ROUTES[_audit_task], "expires": _audit_interval},
    }

# Idle active learning (endoreg_db.services.jobs.idle_active_learning) is opt-in.
# The JSON object is validated by IdleActiveLearningSettings on every tick, which
# fails loudly; queued runs are never promoted to the active model.
_IDLE_ACTIVE_LEARNING_JSON = os.getenv("ENDOREG_IDLE_ACTIVE_LEARNING_JSON", "").strip()
if _IDLE_ACTIVE_LEARNING_JSON:
    _idle_active_learning_config = json.loads(_IDLE_ACTIVE_LEARNING_JSON)
    if not isinstance(_idle_active_learning_config, dict):
        raise ValueError("ENDOREG_IDLE_ACTIVE_LEARNING_JSON must be a JSON object.")
    ENDOREG_IDLE_ACTIVE_LEARNING = _idle_active_learning_config
    CELERY_BEAT_SCHEDULE["idle-active-learning"] = {
        "task": "endoreg_db.idle_active_learning_tick",
        "schedule": 300.0,
        "options": {
            "queue": CELERY_MAINTENANCE_QUEUE,
            "routing_key": CELERY_MAINTENANCE_QUEUE,
            "expires": 290,
        },
    }
if os.getenv("ENDOREG_ENABLE_STORAGE_BALANCING", "0").strip().lower() in {
    "1",
    "true",
    "yes",
    "on",
}:
    ENDOREG_REMOTE_PROCESSED_VIDEO_PROVIDER = (
        "lx_annotate.hub.storage_provider.materialize_current_processed_video"
    )
    ENDOREG_REMOTE_PROCESSED_REPORT_PROVIDER = (
        "lx_annotate.hub.storage_report_provider.materialize_current_processed_report"
    )
    CELERY_BEAT_SCHEDULE["reconcile-storage-balancing"] = {
        "task": "lx_annotate.reconcile_storage_balancing",
        "schedule": 60.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 55,
        },
    }
    CELERY_BEAT_SCHEDULE["recover-storage-balance-work-items"] = {
        "task": "lx_annotate.recover_storage_balance_work_items",
        "schedule": 60.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 55,
        },
    }
    CELERY_BEAT_SCHEDULE["sync-storage-node-telemetry"] = {
        "task": "lx_annotate.sync_storage_node_telemetry",
        "schedule": 30.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 25,
        },
    }
    CELERY_BEAT_SCHEDULE["reconcile-storage-inventories"] = {
        "task": "lx_annotate.reconcile_storage_inventories",
        "schedule": 300.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 295,
        },
    }
    CELERY_BEAT_SCHEDULE["expire-storage-reservations"] = {
        "task": "lx_annotate.expire_storage_reservations",
        "schedule": 60.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 55,
        },
    }
    CELERY_BEAT_SCHEDULE["reconcile-retired-storage-envelopes"] = {
        "task": "lx_annotate.reconcile_retired_storage_envelopes",
        "schedule": 300.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 295,
        },
    }
    CELERY_BEAT_SCHEDULE["reconcile-storage-rotation-cleanup"] = {
        "task": "lx_annotate.reconcile_storage_rotation_cleanup",
        "schedule": 60.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 55,
        },
    }
    CELERY_BEAT_SCHEDULE["dispatch-pending-storage-operator-controls"] = {
        "task": "lx_annotate.dispatch_pending_storage_operator_controls",
        "schedule": 30.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 25,
        },
    }
    CELERY_BEAT_SCHEDULE["dispatch-pending-storage-publications"] = {
        "task": "lx_annotate.dispatch_pending_storage_publications",
        "schedule": 30.0,
        "options": {
            "queue": CELERY_HUB_TRANSFER_QUEUE,
            "routing_key": CELERY_HUB_TRANSFER_QUEUE,
            "expires": 25,
        },
    }
# Verified local reaping is scheduled on senders unless a deployment retains
# processed copies. A central hub holds the only processed master and never
# schedules it; the reaper also refuses to run there.
if (
    LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY == "eligible_after_verified_apply"
    and ENDOREG_DEPLOYMENT_ROLE != "central_hub"
):
    CELERY_BEAT_SCHEDULE["reap-verified-local-processed-videos"] = {
        "task": "lx_annotate.reap_verified_local_processed_videos",
        "schedule": 900.0,
        "options": {
            "queue": CELERY_MAINTENANCE_QUEUE,
            "routing_key": CELERY_MAINTENANCE_QUEUE,
            "expires": 850,
        },
    }
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_TASK_TRACK_STARTED = True
CELERY_TASK_TIME_LIMIT = 60 * 60 * 6
CELERY_TASK_SOFT_TIME_LIMIT = 60 * 60 * 5


def _is_non_dev_central_hub_profile() -> bool:
    return (
        ENDOREG_DEPLOYMENT_ROLE == "central_hub"
        and not _is_dev_settings
        and "settings_test" not in _settings_module
    )


def _require_env_var(*names: str) -> None:
    if any(os.getenv(name, "").strip() for name in names):
        return
    joined = " or ".join(names)
    raise RuntimeError(
        f"{joined} must be set when ENDOREG_DEPLOYMENT_ROLE=central_hub.",
    )


def _validate_hub_transfer_security_contract() -> None:
    if (
        ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS
        and ENDOREG_DEPLOYMENT_ROLE != "central_hub"
    ):
        raise RuntimeError(
            "ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS=true requires "
            "ENDOREG_DEPLOYMENT_ROLE=central_hub.",
        )
    if ENDOREG_ENABLE_STORAGE_BALANCING and (
        ENDOREG_DEPLOYMENT_ROLE != "central_hub"
        or not ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS
    ):
        raise RuntimeError(
            "ENDOREG_ENABLE_STORAGE_BALANCING=true requires an enabled central_hub transfer profile.",
        )
    if ENDOREG_DEPLOYMENT_ROLE != "central_hub":
        return
    if not ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT:
        raise RuntimeError(
            "ENDOREG_DEPLOYMENT_ROLE=central_hub requires "
            "ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT=true.",
        )
    if not ENDOREG_HUB_TRANSFER_REQUIRE_MTLS:
        raise RuntimeError(
            "ENDOREG_DEPLOYMENT_ROLE=central_hub requires "
            "ENDOREG_HUB_TRANSFER_REQUIRE_MTLS=true.",
        )
    if (
        not ENDOREG_HUB_TRANSFER_MTLS_META_KEY
        or not ENDOREG_HUB_TRANSFER_MTLS_META_VALUE
    ):
        raise RuntimeError(
            "ENDOREG_DEPLOYMENT_ROLE=central_hub requires "
            "ENDOREG_HUB_TRANSFER_MTLS_META_KEY and "
            "ENDOREG_HUB_TRANSFER_MTLS_META_VALUE.",
        )
    if (
        ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS
        and not ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES
    ):
        raise RuntimeError(
            "ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS=true requires at least one "
            "ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES path.",
        )
    if ENDOREG_ENABLE_STORAGE_BALANCING:
        for variable in (
            "HUB_STORAGE_NODES_FILE",
            "HUB_STORAGE_STAGING_DIRECTORY",
            "HUB_STORAGE_POLICY_VERSION",
            "HUB_STORAGE_TELEMETRY_MAX_AGE_SECONDS",
            "HUB_STORAGE_SAFETY_MARGIN_BYTES",
            "HUB_STORAGE_RESERVATION_TTL_SECONDS",
            "HUB_STORAGE_CAPACITY_PRESSURE_BASIS_POINTS",
            "HUB_STORAGE_CAPACITY_TARGET_BASIS_POINTS",
            "HUB_STORAGE_MINIMUM_FILESYSTEM_HEADROOM_BYTES",
            "HUB_STORAGE_MAX_WORK_ITEMS",
        ):
            _require_env_var(variable)


_validate_hub_transfer_security_contract()

# -----------------------------------------------------------------------------
# 2. CORE SETTINGS
# -----------------------------------------------------------------------------

DEBUG = config.debug
ALLOWED_HOSTS = config.allowed_hosts
CORS_ALLOWED_ORIGINS = config.cors_allowed_origins

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django_vite",
    "lx_annotate",
    "endoreg_db",
    "lx_dtypes.django",
    "rest_framework",
    "django_extensions",
    "corsheaders",
    "whitenoise.runserver_nostatic",
    "whitenoise",
    "drf_spectacular",
    "modeltranslation",
    "ninja",
    "django_linear_migrations",
]

# lx_dtypes may evaluate parameterized field hints at runtime
# (e.g. models.ManyToManyField[T, U]). Django field classes are not
# subscriptable by default, so provide a minimal compatibility shim.
for _field_cls in (models.ManyToManyField, models.ForeignKey, models.OneToOneField):
    field_cls: Any = _field_cls
    if not hasattr(field_cls, "__class_getitem__"):
        field_cls.__class_getitem__ = classmethod(
            lambda cls, item: cls,
        )  # type: ignore[attr-defined]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "lx_annotate.middleware.request_throttle.FrontendRequestThrottleMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "lx_annotate.middleware.lookup_tracker.KnowledgeBaseLookupTrackerLoggingMiddleware",
    "lx_annotate.middleware.PdfStreamFrameOptionsMiddleware",
    "endoreg_db.services.privacy.response_boundary.IdentityHashResponseMiddleware",
]

ROOT_URLCONF = "lx_annotate.urls"
WSGI_APPLICATION = "lx_annotate.wsgi.application"

FFMPEG_TRANSCODE_QUALITY_MODE = get_ffmpeg_transcode_quality_mode()
REPORT_IMPORT_REQUIRE_NATIVE_SNAPSHOT = env_bool(
    "REPORT_IMPORT_REQUIRE_NATIVE_SNAPSHOT",
    False,
)
MODEL_TRAINING_JOB_MODE = get_model_training_job_mode()
MODEL_TRAINING_STAGING_ROOT = get_model_training_staging_root()
# Enable loss detection only when maintenance workers can read every trainer's outputs.
MODEL_TRAINING_SHARED_ARTIFACTS = {"0": False, "1": True}[
    os.getenv("MODEL_TRAINING_SHARED_ARTIFACTS", "0")
]
LX_ANNOTATE_REQUEST_THROTTLE_DIRECTORY = parse_request_throttle_directory(
    os.getenv("LX_ANNOTATE_REQUEST_THROTTLE_DIRECTORY", "")
)

# -----------------------------------------------------------------------------
# 3. TEMPLATES & FRONTEND
# -----------------------------------------------------------------------------

TEMPLATES_DIR = BASE_DIR / "lx_annotate" / "templates"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [TEMPLATES_DIR],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "django.template.context_processors.static",
            ],
        },
    },
]

# -----------------------------------------------------------------------------
# 4. DATABASE
# -----------------------------------------------------------------------------

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": _runtime_paths.runtime_root / "db.postgresql",
    },
}

# -----------------------------------------------------------------------------
# 5. STATIC, MEDIA & VITE
# -----------------------------------------------------------------------------

STATIC_URL = "/static/"

# DESTINATION: Where 'collectstatic' copies files TO (Production serving folder)
# Keep as string because Django settings expect STATIC_ROOT to be a string.
STATIC_ROOT = str(config.static_root)
# SOURCES: Where Django looks for files to collect
STATICFILES_DIRS = [
    # Root source directory so /static/* and /static/assets/* resolve correctly.
    (REPO_ROOT / "static"),
]

STATICFILES_STORAGE = "whitenoise.storage.CompressedManifestStaticFilesStorage"

# Media (User Uploads)
_configured_media_url = str(os.getenv("MEDIA_URL", "") or "").strip()
if (
    not _configured_media_url
    or _configured_media_url == "/media/"
    or _configured_media_url.startswith("/media/")
):
    MEDIA_URL = PROTECTED_MEDIA_URL
else:
    MEDIA_URL = _configured_media_url
os.environ["MEDIA_URL"] = MEDIA_URL
MEDIA_ROOT = PROTECTED_MEDIA_ROOT
DEFAULT_STORAGE_BACKEND = "lx_annotate.storage.encrypted.EncryptedStorage"

STORAGES = {
    "default": {
        "BACKEND": DEFAULT_STORAGE_BACKEND,
    },
    "staticfiles": {
        "BACKEND": STATICFILES_STORAGE,
    },
}

if _is_non_dev_central_hub_profile():
    _require_env_var("LX_RUNTIME_ROOT")
    _require_env_var("DJANGO_DB_NAME", "DATABASE_URL")

# -----------------------------------------------------------------------------
# 6. LOGGING & APP PATHS
# -----------------------------------------------------------------------------


LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "verbose": {
            "format": "[{asctime}] {levelname} {name}: {message}",
            "style": "{",
        },
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "verbose"},
    },
    "loggers": {
        "django": {"handlers": ["console"], "level": "INFO", "propagate": False},
        "lx_anonymizer": {"handlers": ["console"], "level": "INFO", "propagate": False},
        "lx_annotate.hub_export.audit": {
            "handlers": ["console"],
            "level": "INFO",
            "propagate": False,
        },
    },
}

# -----------------------------------------------------------------------------
# 7. AUTH & I18N
# -----------------------------------------------------------------------------

AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
    },
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
LANGUAGE_CODE = config.language_code
TIME_ZONE = config.time_zone
USE_I18N = True
USE_TZ = True

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "unique-snowflake",
        "TIMEOUT": 60 * 30,  # 30 minutes
        "OPTIONS": {"MAX_ENTRIES": 1000},  # Limit cache size
    },
}
# DRF Base
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_SCHEMA_CLASS": "lx_annotate.openapi.ApplicationAutoSchema",
}

# Stable names for identical catalog choices shared by multiple record types.
SPECTACULAR_SETTINGS = {
    "PREPROCESSING_HOOKS": ["lx_annotate.openapi.mounted_endpoints"],
    # Nullable choice fields are already marked `nullable`; an extra NullEnum
    # member duplicates `null` in generated TypeScript unions.
    "ENUM_ADD_EXPLICIT_BLANK_NULL_CHOICE": False,
    "ENUM_NAME_OVERRIDES": {
        "CountDistributionTypeEnum": ["uniform", "normal"],
        "NumericValueDistributionReferenceDistributionTypeEnum": [
            "uniform",
            "normal",
            "skewed_normal",
        ],
    },
}

# Keycloak
KEYCLOAK_SERVER_URL = config.keycloak_server_url
KEYCLOAK_CLIENT_ID = config.keycloak_client_id
KEYCLOAK_CLIENT_SECRET = config.keycloak_client_secret


LOGGING = cast(dict[str, Any], LOGGING)
REST_FRAMEWORK = cast(dict[str, Any], REST_FRAMEWORK)
