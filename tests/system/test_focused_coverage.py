# pyright: reportArgumentType=false, reportCallIssue=false
from __future__ import annotations

import importlib
import os
import secrets
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from django.urls import include, path

from lx_annotate.management.commands.export_route_manifest import (
    _callback_methods,
    _callback_source,
    _join_route,
    _walk,
)
from lx_annotate.settings import config as config_mod
from lx_annotate.settings import secret_key as secret_key_mod
from lx_annotate.settings.config import AppConfig, _read_secret_file, load_config


def _fresh_import(module_name: str):
    sys.modules.pop(module_name, None)
    return importlib.import_module(module_name)


def test_read_secret_file_missing_raises_value_error(tmp_path):
    missing = tmp_path / "missing.secret"
    with pytest.raises(ValueError, match="Unable to read private db_password"):
        _read_secret_file(missing, "db_password")


def test_read_secret_file_empty_raises_value_error(tmp_path):
    secret = tmp_path / "empty.secret"
    secret.write_text(" \n", encoding="utf-8")
    secret.chmod(0o600)
    with pytest.raises(ValueError, match="is empty"):
        _read_secret_file(secret, "secret_key")


def test_app_config_parses_and_normalizes_host_and_origin_lists():
    cfg = AppConfig(
        secret_key="x" * 40,
        allowed_hosts="https://api.example.com,localhost:8000/",
        csrf_trusted_origins="api.example.com,127.0.0.1:5173",
        cors_allowed_origins='["frontend.example.com"]',
    )

    assert cfg.allowed_hosts == ["api.example.com", "localhost:8000"]
    assert cfg.csrf_trusted_origins == [
        "https://api.example.com",
        "http://127.0.0.1:5173",
    ]
    assert cfg.cors_allowed_origins == ["https://frontend.example.com"]


def test_app_config_applies_secret_files_when_field_not_explicitly_set(
    tmp_path,
    monkeypatch,
):
    monkeypatch.delenv("DJANGO_SECRET_KEY", raising=False)
    monkeypatch.delenv("DJANGO_DB_PASSWORD", raising=False)
    monkeypatch.delenv("DJANGO_KEYCLOAK_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("OIDC_RP_CLIENT_SECRET", raising=False)
    secret_key_file = tmp_path / "secret.key"
    db_pwd_file = tmp_path / "db.pwd"
    keycloak_secret_file = tmp_path / "keycloak.env"
    secret_key_file.write_text("s" * 64, encoding="utf-8")
    db_pwd_file.write_text("db-pass", encoding="utf-8")
    keycloak_secret_file.write_text(
        'OIDC_RP_CLIENT_SECRET="kc-secret"\n',
        encoding="utf-8",
    )

    for credential in (secret_key_file, db_pwd_file, keycloak_secret_file):
        credential.chmod(0o600)

    cfg = AppConfig(
        secret_key_file=secret_key_file,
        db_password_file=db_pwd_file,
        keycloak_client_secret_file=keycloak_secret_file,
    )

    assert cfg.secret_key == "s" * 64
    assert cfg.db_password == "db-pass"
    assert cfg.keycloak_client_secret == "kc-secret"


def test_app_config_secret_files_override_explicit_values(tmp_path):
    secret_key_file = tmp_path / "secret.key"
    db_pwd_file = tmp_path / "db.pwd"
    secret_key_file.write_text("from-file-secret-" * 3, encoding="utf-8")
    db_pwd_file.write_text("from-file-db", encoding="utf-8")
    secret_key_file.chmod(0o600)
    db_pwd_file.chmod(0o600)

    cfg = AppConfig(
        secret_key="y" * 40,
        db_password="explicit-db-password",
        secret_key_file=secret_key_file,
        db_password_file=db_pwd_file,
    )

    assert cfg.secret_key == "from-file-secret-" * 3
    assert cfg.db_password == "from-file-db"


def test_app_config_treats_blank_secret_file_path_as_none():
    cfg = AppConfig(secret_key="z" * 40, secret_key_file="  ")
    assert cfg.secret_key_file is None


def test_app_config_rejects_short_secret_from_file(monkeypatch, tmp_path):
    monkeypatch.delenv("DJANGO_SECRET_KEY", raising=False)
    secret_key_file = tmp_path / "secret.key"
    secret_key_file.write_text("too-short", encoding="utf-8")
    secret_key_file.chmod(0o600)

    with pytest.raises(ValueError, match="must contain at least 32 characters"):
        AppConfig(secret_key_file=secret_key_file)


def test_app_config_does_not_generate_missing_secret_key(monkeypatch):
    monkeypatch.delenv("DJANGO_SECRET_KEY", raising=False)
    monkeypatch.delenv("DJANGO_SECRET_KEY_FILE", raising=False)

    cfg = AppConfig()

    assert cfg.secret_key == ""


def test_load_config_accepts_legacy_allowed_hosts_env(monkeypatch):
    monkeypatch.delenv("DJANGO_ALLOWED_HOSTS", raising=False)
    monkeypatch.setenv("ALLOWED_HOSTS", "lx-annotate.local,localhost")
    monkeypatch.setenv("DJANGO_SECRET_KEY", "l" * 64)

    cfg = load_config()

    assert cfg.allowed_hosts == ["lx-annotate.local", "localhost"]


def test_load_config_accepts_legacy_allowed_hosts_from_env_file(tmp_path, monkeypatch):
    for key in ("ALLOWED_HOSTS", "DJANGO_ALLOWED_HOSTS", "DJANGO_SECRET_KEY"):
        monkeypatch.delenv(key, raising=False)

    env_file = tmp_path / "settings.env"
    env_file.write_text(
        "\n".join(
            [
                "DJANGO_SECRET_KEY=" + ("m" * 64),
                "ALLOWED_HOSTS=lx-annotate.local,localhost",
            ],
        )
        + "\n",
        encoding="utf-8",
    )

    cfg = load_config(env_file=env_file)

    assert cfg.allowed_hosts == ["lx-annotate.local", "localhost"]


def test_load_config_accepts_secretspec_keycloak_and_timezone_aliases(monkeypatch):
    for key in (
        "DJANGO_KEYCLOAK_CLIENT_ID",
        "DJANGO_KEYCLOAK_CLIENT_SECRET",
        "DJANGO_TIME_ZONE",
    ):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("OIDC_RP_CLIENT_ID", "endoregdb-api")
    monkeypatch.setenv("OIDC_RP_CLIENT_SECRET", "oidc-secret")
    monkeypatch.setenv("TIME_ZONE", "Europe/Berlin")
    monkeypatch.setenv("DJANGO_SECRET_KEY", "n" * 64)

    cfg = load_config()

    assert cfg.keycloak_client_id == "endoregdb-api"
    assert cfg.keycloak_client_secret == "oidc-secret"
    assert cfg.time_zone == "Europe/Berlin"


def test_load_config_accepts_secretspec_keycloak_and_timezone_from_env_file(
    tmp_path,
    monkeypatch,
):
    for key in (
        "DJANGO_KEYCLOAK_CLIENT_ID",
        "DJANGO_KEYCLOAK_CLIENT_SECRET",
        "DJANGO_TIME_ZONE",
        "OIDC_RP_CLIENT_ID",
        "OIDC_RP_CLIENT_SECRET",
        "TIME_ZONE",
        "DJANGO_SECRET_KEY",
    ):
        monkeypatch.delenv(key, raising=False)

    env_file = tmp_path / "settings.env"
    env_file.write_text(
        "\n".join(
            [
                "DJANGO_SECRET_KEY=" + ("o" * 64),
                "OIDC_RP_CLIENT_ID=endoregdb-api",
                "OIDC_RP_CLIENT_SECRET=oidc-secret",
                "TIME_ZONE=Europe/Berlin",
            ],
        )
        + "\n",
        encoding="utf-8",
    )

    cfg = load_config(env_file=env_file)

    assert cfg.keycloak_client_id == "endoregdb-api"
    assert cfg.keycloak_client_secret == "oidc-secret"
    assert cfg.time_zone == "Europe/Berlin"


def test_settings_base_enables_encrypted_storage_backend(monkeypatch):
    monkeypatch.delenv("LX_ANNOTATE_ENCRYPTED_DATA_DIR", raising=False)
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    sys.modules.pop("lx_annotate.settings.settings_base", None)

    settings_base = importlib.import_module("lx_annotate.settings.settings_base")

    assert settings_base.STORAGES["default"]["BACKEND"] == (
        "lx_annotate.storage.encrypted.EncryptedStorage"
    )


def test_settings_base_rejects_missing_secret_in_production(monkeypatch, tmp_path):
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("LX_ANNOTATE_ENCRYPTED_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("DJANGO_SECRET_KEY", raising=False)
    monkeypatch.delenv("DJANGO_SECRET_KEY_FILE", raising=False)
    monkeypatch.delenv("DJANGO_DEBUG", raising=False)
    sys.modules.pop("lx_annotate.settings.settings_base", None)

    with pytest.raises(RuntimeError, match=r"DJANGO_SECRET_KEY is missing"):
        importlib.import_module("lx_annotate.settings.settings_base")


def test_settings_base_requires_explicit_runtime_contract_in_central_hub_mode(
    monkeypatch,
):
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("ENDOREG_DEPLOYMENT_ROLE", "central_hub")

    # Satisfy the security checks so we can reach the DB check
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT", "true")
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_MTLS_META_KEY", "test-key")
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_MTLS_META_VALUE", "test-value")

    monkeypatch.delenv("DJANGO_DB_NAME", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    sys.modules.pop("lx_annotate.settings.settings_base", None)

    with pytest.raises(
        RuntimeError,
        match=r"DJANGO_DB_NAME or DATABASE_URL must be set",
    ):
        importlib.import_module("lx_annotate.settings.settings_base")


def test_settings_base_requires_mtls_meta_contract_for_transfer_api(monkeypatch):
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("ENDOREG_DEPLOYMENT_ROLE", "central_hub")
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT", "1")
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_REQUIRE_MTLS", "1")
    monkeypatch.delenv("ENDOREG_HUB_TRANSFER_MTLS_META_KEY", raising=False)
    monkeypatch.delenv("ENDOREG_HUB_TRANSFER_MTLS_META_VALUE", raising=False)
    sys.modules.pop("lx_annotate.settings.settings_base", None)

    with pytest.raises(
        RuntimeError,
        match=(
            "ENDOREG_DEPLOYMENT_ROLE=central_hub requires "
            "ENDOREG_HUB_TRANSFER_MTLS_META_KEY and "
            "ENDOREG_HUB_TRANSFER_MTLS_META_VALUE"
        ),
    ):
        importlib.import_module("lx_annotate.settings.settings_base")


def test_settings_base_requires_secure_transport_for_transfer_api(monkeypatch):
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("ENDOREG_DEPLOYMENT_ROLE", "central_hub")

    # Force the failure
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT", "0")

    sys.modules.pop("lx_annotate.settings.settings_base", None)

    with pytest.raises(
        RuntimeError,
        match=r"requires ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT=true",
    ):
        importlib.import_module("lx_annotate.settings.settings_base")


def test_settings_base_requires_central_hub_for_enabled_transfer_api(monkeypatch):
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("ENDOREG_DEPLOYMENT_ROLE", "site_node")
    monkeypatch.setenv("ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS", "true")

    sys.modules.pop("lx_annotate.settings.settings_base", None)

    with pytest.raises(
        RuntimeError,
        match=r"ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS=true requires ENDOREG_DEPLOYMENT_ROLE=central_hub",
    ):
        importlib.import_module("lx_annotate.settings.settings_base")


def test_settings_base_exports_typed_hub_recipient_keyring(monkeypatch):
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("ENDOREG_DEPLOYMENT_ROLE", "standalone")
    monkeypatch.setenv(
        "ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES",
        "/run/keys/current.pem,/run/keys/retiring.pem",
    )
    monkeypatch.setenv(
        "ENDOREG_HUB_TRANSFER_REQUIRE_ROOT_OWNED_PRIVATE_KEYS",
        "true",
    )
    sys.modules.pop("lx_annotate.settings.settings_base", None)

    settings_base = importlib.import_module("lx_annotate.settings.settings_base")

    assert settings_base.ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES == (
        Path("/run/keys/current.pem"),
        Path("/run/keys/retiring.pem"),
    )
    assert settings_base.ENDOREG_HUB_TRANSFER_REQUIRE_ROOT_OWNED_PRIVATE_KEYS is True


def test_settings_base_rejects_enabled_receiver_without_recipient_keyring(
    monkeypatch,
):
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("ENDOREG_DEPLOYMENT_ROLE", "central_hub")
    monkeypatch.setenv("ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS", "true")
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT", "true")
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_REQUIRE_MTLS", "true")
    monkeypatch.setenv(
        "ENDOREG_HUB_TRANSFER_MTLS_META_KEY",
        "HTTP_X_CLIENT_CERT_VERIFIED",
    )
    monkeypatch.setenv("ENDOREG_HUB_TRANSFER_MTLS_META_VALUE", "SUCCESS")
    monkeypatch.delenv(
        "ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES",
        raising=False,
    )
    sys.modules.pop("lx_annotate.settings.settings_base", None)

    with pytest.raises(
        RuntimeError,
        match=(
            "ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS=true requires at least one "
            "ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES path"
        ),
    ):
        importlib.import_module("lx_annotate.settings.settings_base")


def test_development_secret_key_returns_empty_when_secret_file_env_is_set(
    monkeypatch,
):
    monkeypatch.setenv("DJANGO_SECRET_KEY_FILE", "/tmp/django.key")
    assert secret_key_mod.get_or_create_development_secret_key() == ""


def test_development_secret_key_reads_existing_key(monkeypatch, tmp_path):
    monkeypatch.delenv("DJANGO_SECRET_KEY_FILE", raising=False)
    monkeypatch.setattr(secret_key_mod, "HOME_DIR", tmp_path)
    existing = tmp_path / "secret.key"
    existing.write_text("m" * 64, encoding="utf-8")

    assert secret_key_mod.get_or_create_development_secret_key() == "m" * 64


def test_development_secret_key_generates_with_audited_atomic_write(
    monkeypatch,
    tmp_path,
):
    monkeypatch.delenv("DJANGO_SECRET_KEY_FILE", raising=False)
    monkeypatch.setattr(secret_key_mod, "HOME_DIR", tmp_path)
    monkeypatch.setattr(
        secret_key_mod,
        "get_random_secret_key",
        lambda: "new-secret-key",
    )
    calls = []

    def _atomic_write_file(**kwargs):
        calls.append(kwargs)
        kwargs["destination"].parent.mkdir(parents=True, exist_ok=True)
        kwargs["destination"].write_bytes(b"".join(kwargs["content"]))
        return kwargs["destination"]

    monkeypatch.setattr(secret_key_mod, "atomic_write_file", _atomic_write_file)

    key = secret_key_mod.get_or_create_development_secret_key()

    assert key == "new-secret-key"
    assert (tmp_path / "secret.key").read_text(encoding="utf-8") == "new-secret-key"
    assert calls == [
        {
            "destination": tmp_path / "secret.key",
            "content": (b"new-secret-key",),
            "required_bytes": 14,
            "file_mode": 0o600,
            "dir_mode": 0o700,
        },
    ]


def test_development_secret_key_fails_loudly_when_atomic_write_fails(
    monkeypatch,
    tmp_path,
):
    monkeypatch.delenv("DJANGO_SECRET_KEY_FILE", raising=False)
    monkeypatch.setattr(secret_key_mod, "HOME_DIR", tmp_path)
    monkeypatch.setattr(
        secret_key_mod,
        "get_random_secret_key",
        lambda: "generated-key",
    )

    def _raise_oserror(**kwargs):  # noqa: ARG001
        raise OSError("read-only fs")

    monkeypatch.setattr(secret_key_mod, "atomic_write_file", _raise_oserror)

    with pytest.raises(OSError, match="read-only fs"):
        secret_key_mod.get_or_create_development_secret_key()


def test_route_manifest_helper_functions_cover_key_paths():
    assert _join_route("api/", "status/") == "api/status/"

    def function_callback():
        return None

    class ViewSet:
        http_method_names = ["get", "post", "options", "head", "trace"]

    class_callback = SimpleNamespace(
        cls=ViewSet,
        __qualname__="ViewSetHandler",
        __name__="handler",
        __module__="demo.module",
    )
    source, cb_name = _callback_source(class_callback)
    assert source == f"{ViewSet.__module__}.ViewSet"
    assert cb_name == "ViewSetHandler"
    assert _callback_methods(class_callback) == ["GET", "POST"]

    action_callback = SimpleNamespace(actions={"get": "list", "post": "create"})
    assert _callback_methods(action_callback) == ["GET", "POST"]
    assert _callback_methods(function_callback) == ["ANY"]


def test_walk_handles_nested_resolvers():
    def ping_view(request):  # noqa: ARG001
        return None

    urlpatterns = [
        path("api/", include(([path("ping/", ping_view, name="ping")], "api"))),
    ]

    rows = _walk(urlpatterns)
    assert any(row.path == "api/ping/" and row.name == "ping" for row in rows)


def test_settings_dev_import_uses_static_vite_manifest_and_allow_any(monkeypatch):
    monkeypatch.setenv("ENFORCE_AUTH", "0")
    module = _fresh_import("lx_annotate.settings.settings_dev")

    manifest_path = Path(module.DJANGO_VITE["default"]["manifest_path"])
    assert manifest_path == Path(module.STATIC_ROOT) / ".vite" / "manifest.json"
    assert module.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] == [
        "rest_framework.permissions.AllowAny",
    ]
    assert (
        module.LX_DTYPES_HOST_MODELS_MODULE
        == "endoreg_db.integrations.lx_dtypes_host_models"
    )


def test_settings_prod_import_uses_static_vite_manifest(monkeypatch, tmp_path):
    from endoreg_db.utils.file_operations import atomic_write_file

    salt_file = atomic_write_file(
        destination=tmp_path / "identity-salt",
        content=(secrets.token_hex(32).encode("ascii"),),
        file_mode=0o600,
    )
    monkeypatch.setenv("DJANGO_SALT_FILE", str(salt_file))
    import lx_annotate.settings.settings_base as base

    dummy_config = SimpleNamespace(
        static_root=str(tmp_path / "static-root"),
        allowed_hosts=["api.example.com"],
        csrf_trusted_origins=["https://api.example.com"],
        cors_allowed_origins=["https://frontend.example.com"],
        keycloak_client_secret="kc-secret",
        db_engine="django.db.backends.postgresql",
        db_name="lx",
        db_user="lx",
        db_password="db-pass",
        db_host="localhost",
        db_port="5432",
        db_sslmode="prefer",
    )
    monkeypatch.setattr(config_mod, "load_config", lambda env_file=None: dummy_config)
    base.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] = [
        "rest_framework.permissions.IsAuthenticated",
    ]
    monkeypatch.setenv("ENFORCE_AUTH", "1")

    module = _fresh_import("lx_annotate.settings.settings_prod")

    assert module.STATIC_ROOT == str(tmp_path / "static-root")
    assert module.DJANGO_VITE["default"]["manifest_path"] == os.path.join(
        str(tmp_path / "static-root"),
        ".vite",
        "manifest.json",
    )
    assert module.CORS_ALLOWED_ORIGINS == ["https://frontend.example.com"]
    assert (
        module.LX_DTYPES_HOST_MODELS_MODULE
        == "endoreg_db.integrations.lx_dtypes_host_models"
    )


def test_settings_prod_import_reads_luxnix_style_service_environment(
    monkeypatch,
    tmp_path,
):
    from endoreg_db.utils.file_operations import atomic_write_file

    salt_file = atomic_write_file(
        destination=tmp_path / "identity-salt",
        content=(secrets.token_hex(32).encode("ascii"),),
        file_mode=0o600,
    )
    monkeypatch.setenv("DJANGO_SALT_FILE", str(salt_file))
    app_data_dir = tmp_path / "lx-annotate-data"
    app_data_dir.mkdir(parents=True, exist_ok=True)
    static_root = tmp_path / "static-root"
    django_secret_file = tmp_path / "django-secret"
    django_secret_file.write_text("p" * 64, encoding="utf-8")
    db_password_file = tmp_path / "database-password"
    db_password_file.write_text("super-secret-db-password", encoding="utf-8")
    oidc_secret_file = tmp_path / "oidc-client-secret"
    oidc_secret_file.write_text("oidc-secret-from-service", encoding="utf-8")
    for credential in (django_secret_file, db_password_file, oidc_secret_file):
        credential.chmod(0o600)
    monkeypatch.setenv("LX_ANNOTATE_DATA_DIR", str(app_data_dir))
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("ENFORCE_AUTH", "1")
    monkeypatch.delenv("DJANGO_SECRET_KEY", raising=False)
    monkeypatch.setenv("DJANGO_SECRET_KEY_FILE", str(django_secret_file))
    monkeypatch.setenv("DJANGO_ALLOWED_HOSTS", "annotate.example.test,localhost")
    monkeypatch.setenv("DJANGO_CSRF_TRUSTED_ORIGINS", "https://annotate.example.test")
    monkeypatch.setenv("DJANGO_CORS_ALLOWED_ORIGINS", "https://frontend.example.test")
    monkeypatch.delenv("ALLOWED_HOSTS", raising=False)
    monkeypatch.setenv("DJANGO_STATIC_ROOT", str(static_root))
    monkeypatch.setenv("DJANGO_DB_NAME", "lxAnnotateLocal")
    monkeypatch.setenv("DJANGO_DB_USER", "lxAnnotateLocal")
    monkeypatch.delenv("DJANGO_DB_PASSWORD", raising=False)
    monkeypatch.setenv("DJANGO_DB_PASSWORD_FILE", str(db_password_file))
    monkeypatch.setenv("DJANGO_DB_HOST", "postgres.internal")
    monkeypatch.setenv("DJANGO_DB_PORT", "5434")
    monkeypatch.setenv("DJANGO_DB_SSLMODE", "require")
    monkeypatch.delenv("OIDC_RP_CLIENT_SECRET", raising=False)
    monkeypatch.setenv("DJANGO_KEYCLOAK_CLIENT_SECRET_FILE", str(oidc_secret_file))
    monkeypatch.setenv("DJANGO_DEBUG", "False")

    sys.modules.pop("endoreg_db.config.settings.keycloak", None)
    sys.modules.pop("lx_annotate.settings.settings_prod", None)
    sys.modules.pop("lx_annotate.settings.settings_base", None)
    module = importlib.import_module("lx_annotate.settings.settings_prod")

    assert Path(module.STATIC_ROOT) == static_root
    assert (
        module.STORAGES["default"]["BACKEND"]
        == "lx_annotate.storage.encrypted.EncryptedStorage"
    )
    assert (
        module.STORAGES["staticfiles"]["BACKEND"]
        == "whitenoise.storage.CompressedStaticFilesStorage"
    )
    assert module.ALLOWED_HOSTS == ["annotate.example.test", "localhost"]
    assert module.CSRF_TRUSTED_ORIGINS == ["https://annotate.example.test"]
    assert module.CORS_ALLOWED_ORIGINS == ["https://frontend.example.test"]
    assert module.DATABASES["default"] == {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": "lxAnnotateLocal",
        "USER": "lxAnnotateLocal",
        "PASSWORD": "super-secret-db-password",
        "HOST": "postgres.internal",
        "PORT": "5434",
        "CONN_MAX_AGE": 60,
        "OPTIONS": {
            "sslmode": "require",
        },
    }
    assert module.config.keycloak_client_secret == "oidc-secret-from-service"
    assert bool(module.OIDC_RP_CLIENT_SECRET)
    assert module.OIDC_RP_SCOPES.split().count("groups") == 1
    assert module.DEBUG is False


# Pinned here because this published value must stay rejected in production even
# if the development fallback is changed later.
PUBLISHED_DEV_SECRET_KEY = "django-insecure-dev-only-change-me-000000000000"


def _probe_settings_prod_import(
    tmp_path: Path,
    *,
    debug: str,
    secret_key: str | None,
) -> subprocess.CompletedProcess[str]:
    """Import settings_prod in a fresh process where only the signing key varies."""
    from endoreg_db.utils.file_operations import atomic_write_file

    runtime_root = tmp_path / "data"
    runtime_root.mkdir()
    # Selected before any repository env file, so host values cannot leak in.
    (runtime_root / ".env.systemd").write_text("", encoding="utf-8")
    salt_file = atomic_write_file(
        destination=tmp_path / "identity-salt",
        content=(secrets.token_hex(32).encode("ascii"),),
        file_mode=0o600,
    )
    env = {
        **os.environ,
        "DJANGO_SETTINGS_MODULE": "lx_annotate.settings.settings_prod",
        "DJANGO_DEBUG": debug,
        "DJANGO_SALT_FILE": str(salt_file),
        "DJANGO_STATIC_ROOT": str(tmp_path / "staticfiles"),
        "DJANGO_ALLOWED_HOSTS": "annotate.example.test",
        "DJANGO_CSRF_TRUSTED_ORIGINS": "https://annotate.example.test",
        "DJANGO_CORS_ALLOWED_ORIGINS": "https://annotate.example.test",
        "DJANGO_DB_PASSWORD": "synthetic-db-password",
        "DJANGO_KEYCLOAK_CLIENT_SECRET": "synthetic-keycloak-secret",
        "ENFORCE_AUTH": "1",
        "LX_RUNTIME_ROOT": str(runtime_root),
    }
    for name in (
        "DJANGO_SECRET_KEY",
        "DJANGO_SECRET_KEY_FILE",
        "DJANGO_SIGNING_KEYRING_FILE",
        "DJANGO_DB_PASSWORD_FILE",
        "DJANGO_KEYCLOAK_CLIENT_SECRET_FILE",
    ):
        env.pop(name, None)
    if secret_key is not None:
        env["DJANGO_SECRET_KEY"] = secret_key
    probe = (
        "from lx_annotate.settings import settings_prod as module; "
        "print('LOADED', module.DEBUG, module.SECRET_KEY)"
    )
    return subprocess.run(
        [sys.executable, "-c", probe],
        cwd=Path(__file__).resolve().parents[2],
        env=env,
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )


def test_settings_prod_rejects_missing_secret_key_with_debug_enabled(tmp_path):
    result = _probe_settings_prod_import(tmp_path, debug="true", secret_key=None)

    assert result.returncode != 0, result.stdout
    assert "RuntimeError: DJANGO_SECRET_KEY is missing" in result.stderr


@pytest.mark.parametrize("debug", ["true", "false"])
def test_settings_prod_rejects_published_dev_secret_key(tmp_path, debug):
    result = _probe_settings_prod_import(
        tmp_path, debug=debug, secret_key=PUBLISHED_DEV_SECRET_KEY
    )

    assert result.returncode != 0, result.stdout
    assert "DJANGO_SECRET_KEY is missing/unsafe" in result.stderr
    assert PUBLISHED_DEV_SECRET_KEY not in result.stderr


def test_settings_prod_loads_valid_secret_key_with_debug_enabled(tmp_path):
    key = "synthetic-production-signing-key-" + "0" * 32
    result = _probe_settings_prod_import(tmp_path, debug="true", secret_key=key)

    assert result.returncode == 0, result.stderr
    assert f"LOADED False {key}" in result.stdout


@pytest.mark.parametrize("debug", ["true", "false"])
def test_secret_key_fallback_depends_only_on_settings_dev(monkeypatch, tmp_path, debug):
    import lx_annotate.settings as settings_package

    name = "lx_annotate.settings.settings_base"
    # Keep host env files out, and restore the original module after the test.
    monkeypatch.setattr(
        config_mod, "load_runtime_environment", lambda root: tmp_path / "absent.env"
    )
    monkeypatch.setattr(settings_package, "settings_base", sys.modules[name])
    monkeypatch.delitem(sys.modules, name)
    for variable in (
        "DJANGO_SECRET_KEY",
        "DJANGO_SECRET_KEY_FILE",
        "DJANGO_SIGNING_KEYRING_FILE",
    ):
        monkeypatch.delenv(variable, raising=False)
    monkeypatch.setenv("DJANGO_DEBUG", debug)

    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_test")
    with pytest.raises(RuntimeError, match=r"DJANGO_SECRET_KEY is missing"):
        importlib.import_module(name)

    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_dev")
    assert importlib.import_module(name).SECRET_KEY == PUBLISHED_DEV_SECRET_KEY


def test_asgi_module_import_initializes_wrapped_apps():
    from django.core.handlers.asgi import ASGIHandler

    from lx_annotate import asgi

    assert isinstance(asgi.django_app, ASGIHandler)
    assert asgi.application.default is asgi.django_app
    assert any(
        route.path == "/analytics" and route.app is asgi.analytics
        for route in asgi.application.routes
    )
    assert os.environ["DJANGO_SETTINGS_MODULE"] == "lx_annotate.settings.settings_test"
