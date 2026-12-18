from __future__ import annotations

import importlib
import os
import runpy
import subprocess
import sys
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import pytest
from django.conf import settings

KEYCLOAK_MODULE = "endoreg_db.config.settings.keycloak"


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


@pytest.fixture
def load_dev_settings(monkeypatch: pytest.MonkeyPatch) -> Callable[[str | None], Any]:
    """Execute settings_dev on the isolated test base without caching the module.

    settings_base is already loaded by settings_test, so the repository .env and
    its credential files are never read here.
    """
    # Importing this package during a test redirects DJANGO_SETTINGS_MODULE;
    # registering the current value makes monkeypatch restore it.
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", settings.SETTINGS_MODULE)
    # Enforced login must override this; monkeypatch restores the original.
    monkeypatch.setenv("DJANGO_DEBUG", "True")
    keycloak_package = importlib.import_module("endoreg_db.config.settings")
    for name in tuple(os.environ):
        if name.startswith(("KEYCLOAK_", "OIDC_")):
            monkeypatch.delenv(name)
    monkeypatch.setattr(
        keycloak_package,
        "keycloak",
        SimpleNamespace(**runpy.run_module(KEYCLOAK_MODULE)),
        raising=False,
    )

    def load(enforce_auth: str | None) -> Any:
        if enforce_auth is None:
            monkeypatch.delenv("ENFORCE_AUTH", raising=False)
        else:
            monkeypatch.setenv("ENFORCE_AUTH", enforce_auth)
        values = runpy.run_module("lx_annotate.settings.settings_dev")
        # Failed assertions print this object, so keep credentials out of it.
        return SimpleNamespace(
            ENFORCE_AUTH=values["ENFORCE_AUTH"],
            DEBUG=values["DEBUG"],
            HAS_CLIENT_SECRET=bool(values.get("OIDC_RP_CLIENT_SECRET")),
            MIDDLEWARE=values["MIDDLEWARE"],
            REST_FRAMEWORK=values["REST_FRAMEWORK"],
        )

    return load


@pytest.mark.parametrize("value", ["1", "true", "True", None])
def test_dev_settings_enforce_auth_for_true_spellings(load_dev_settings, value) -> None:
    """Enforcement also loads without any Keycloak environment value."""
    dev = load_dev_settings(value)

    assert dev.ENFORCE_AUTH is True
    # Both inputs to EndoReg's role-check bypass must be off.
    assert dev.DEBUG is False
    assert os.environ["DJANGO_DEBUG"] == "False"
    assert dev.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] == [
        "rest_framework.permissions.IsAuthenticated",
        "endoreg_db.authz.permissions.PolicyPermission",
    ]
    assert (
        "endoreg_db.authz.auth.KeycloakJWTAuthentication"
        in dev.REST_FRAMEWORK["DEFAULT_AUTHENTICATION_CLASSES"]
    )
    assert "endoreg_db.authz.middleware.LoginRequiredForAPIsMiddleware" in (
        dev.MIDDLEWARE
    )


@pytest.mark.parametrize("value", ["0", "false", "False"])
def test_dev_settings_stay_open_when_auth_is_disabled(load_dev_settings, value) -> None:
    dev = load_dev_settings(value)

    assert dev.ENFORCE_AUTH is False
    assert dev.DEBUG is True
    assert dev.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] == [
        "rest_framework.permissions.AllowAny",
    ]


def test_dev_settings_use_resolved_keycloak_secret(
    load_dev_settings, monkeypatch
) -> None:
    """AppConfig reads the secret file; development login must use its result."""
    from lx_annotate.settings import settings_base

    monkeypatch.setattr(settings_base.config, "keycloak_client_secret", "")
    assert load_dev_settings("1").HAS_CLIENT_SECRET is False

    monkeypatch.setattr(settings_base.config, "keycloak_client_secret", "synthetic")
    assert load_dev_settings("1").HAS_CLIENT_SECRET is True


@pytest.mark.parametrize("value", ["", "ture", "2"])
def test_dev_settings_reject_malformed_enforce_auth(load_dev_settings, value) -> None:
    with pytest.raises(ValueError, match="ENFORCE_AUTH must be a boolean"):
        load_dev_settings(value)


def test_dev_settings_fail_closed_without_keycloak_integration(
    load_dev_settings, monkeypatch
) -> None:
    monkeypatch.delattr("endoreg_db.config.settings.keycloak")
    monkeypatch.setitem(sys.modules, KEYCLOAK_MODULE, None)

    with pytest.raises(
        RuntimeError, match="Development Keycloak integration failed to load"
    ) as error:
        load_dev_settings("1")

    assert isinstance(error.value.__cause__, ImportError)
