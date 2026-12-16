from __future__ import annotations

import os
import subprocess
import sys

from django.conf import settings


def test_which_settings_are_used():
    # Replace 'settings_test' with a unique value only found in your test settings
    # e.g., if you set DEBUG=False in tests but True in dev:
    print(f"DEBUG is: {settings.DEBUG}")
    print(f"Database is: {settings.DATABASES['default']['ENGINE']}")
    assert "settings_test" in settings.SETTINGS_MODULE


def test_test_settings_isolate_inherited_identity_and_media_secrets():
    inherited = {
        "DJANGO_SALT": "invalid-inherited-salt",
        "DJANGO_SALT_FILE": "/unavailable/salt",
        "DJANGO_IDENTITY_SALT_KEYRING_FILE": "/unavailable/identity.yml",
        "DJANGO_IDENTITY_CENTER_ID": "inherited-center",
        "DJANGO_IDENTITY_SALT_GENERATION": "invalid-generation",
        "DJANGO_IDENTITY_SALT_DELIVERY": "secretspec",
        "DJANGO_IDENTITY_SALT_BUNDLE": "invalid-bundle",
        "LX_ANNOTATE_MASTER_KEY": "invalid-inherited-key",
        "LX_ANNOTATE_MASTER_KEY_FILE": "/unavailable/master.key",
        "LX_ANNOTATE_MASTER_KEYRING_FILE": "/unavailable/master.yml",
        "LX_DTYPES_KB_REGISTRY": "/unavailable/registry.json",
    }
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            "import os, sys; "
            "from lx_annotate.settings import settings_test; "
            "from endoreg_db.config.identity_hashing import validate_identity_salt; "
            "assert validate_identity_salt(settings_test.DJANGO_SALT); "
            "assert all(name not in os.environ for name in sys.argv[1:])",
            *inherited,
        ],
        env={**os.environ, "DJANGO_SECRET_KEY": "", **inherited},
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    assert result.returncode == 0, result.stderr


def test_hub_transfer_tasks_use_their_own_queue() -> None:
    queue_name = settings.CELERY_HUB_TRANSFER_QUEUE
    assert queue_name == "hub_transfer"
    for task_name in (
        "lx_annotate.run_outbound_hub_transfer_job",
        "lx_annotate.reconcile_outbound_hub_transfer_job",
        "lx_annotate.recover_stale_outbound_hub_transfer_jobs",
        "lx_annotate.execute_storage_balance_work_item",
        "lx_annotate.reconcile_storage_balancing",
        "lx_annotate.recover_storage_balance_work_items",
        "lx_annotate.ingest_processed_storage_artifact",
        "lx_annotate.publish_storage_artifact",
        "lx_annotate.dispatch_pending_storage_publications",
        "lx_annotate.execute_storage_rotation_cleanup",
        "lx_annotate.reconcile_storage_rotation_cleanup",
        "lx_annotate.sync_storage_node_telemetry",
        "lx_annotate.reconcile_storage_inventories",
        "lx_annotate.expire_storage_reservations",
        "lx_annotate.cleanup_retired_storage_envelope",
        "lx_annotate.reconcile_retired_storage_envelopes",
    ):
        assert settings.CELERY_TASK_ROUTES[task_name] == {
            "queue": queue_name,
            "routing_key": queue_name,
        }
