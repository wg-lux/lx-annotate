from __future__ import annotations

from pathlib import Path

import pytest

from lx_annotate.settings import config


@pytest.mark.parametrize("retiring", [True, False])
def test_signing_manifest_never_trusts_retired_signatures(
    tmp_path, monkeypatch, retiring
):
    import yaml
    from django.core.signing import BadSignature, Signer

    for variable in (
        "DJANGO_SECRET_KEY",
        "DJANGO_SECRET_KEY_FILE",
        "DJANGO_SIGNING_KEYRING_FILE",
    ):
        monkeypatch.delenv(variable, raising=False)
    active = tmp_path / "active"
    previous = tmp_path / "previous"
    active.write_text("new-signing-generation-" * 3)
    previous.write_text("previous-signing-generation-" * 3)
    manifest = tmp_path / "ring.yml"
    manifest.write_text(
        yaml.safe_dump(
            {
                "schema_version": 1,
                "active": str(active),
                "retiring": [str(previous)] if retiring else [],
            }
        )
    )
    for path in (active, previous, manifest):
        path.chmod(0o600)
    monkeypatch.setenv("DJANGO_SIGNING_KEYRING_FILE", str(manifest))
    # A configured ring takes precedence even over a missing single-key file.
    monkeypatch.setenv("DJANGO_SECRET_KEY_FILE", str(tmp_path / "missing"))
    resolved = config.load_config()
    signer = Signer(
        key=resolved.secret_key, fallback_keys=resolved.secret_key_fallbacks
    )
    old_signature = Signer(key=previous.read_text(), fallback_keys=[]).sign("payload")
    assert signer.unsign(signer.sign("payload")) == "payload"
    assert resolved.secret_key_fallbacks == []
    with pytest.raises(BadSignature):
        signer.unsign(old_signature)


@pytest.mark.parametrize(
    "failure", ["missing", "public", "malformed", "duplicate", "unsafe_key"]
)
def test_signing_manifest_fails_closed(tmp_path, monkeypatch, failure):
    import yaml

    key = tmp_path / "active"
    key.write_text(
        "short" if failure == "unsafe_key" else "new-signing-generation-" * 3
    )
    key.chmod(0o600)
    manifest = tmp_path / "ring.yml"
    if failure != "missing":
        manifest.write_text(
            "["
            if failure == "malformed"
            else yaml.safe_dump(
                {
                    "schema_version": 1,
                    "active": str(key),
                    "retiring": [],
                }
            )
            + ("schema_version: 1\n" if failure == "duplicate" else "")
        )
        manifest.chmod(0o644 if failure == "public" else 0o600)
    monkeypatch.setenv("DJANGO_SIGNING_KEYRING_FILE", str(manifest))
    monkeypatch.setenv("DJANGO_SECRET_KEY", "otherwise-valid-single-key-" * 3)
    with pytest.raises(ValueError):
        config.load_config()


def test_no_signing_manifest_disables_implicit_fallbacks(monkeypatch):
    monkeypatch.delenv("DJANGO_SIGNING_KEYRING_FILE", raising=False)
    monkeypatch.delenv("DJANGO_SECRET_KEY_FILE", raising=False)
    resolved = config.AppConfig(
        secret_key="existing-inline-signing-key-" * 3,
        secret_key_fallbacks=["unrequested-retiring-key-" * 3],
    )
    assert resolved.secret_key_fallbacks == []


def test_runtime_root_loaded_before_endoreg_path_resolution(tmp_path, monkeypatch):
    from endoreg_db.utils.paths import clear_runtime_paths_cache, get_runtime_paths

    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.delenv("LX_RUNTIME_ROOT", raising=False)
    root = tmp_path / "runtime"
    env_file = tmp_path / ".env.systemd"
    env_file.write_text(f'LX_RUNTIME_ROOT="{root}"\n', encoding="utf-8")
    clear_runtime_paths_cache()
    try:
        assert config.load_runtime_environment(tmp_path) == env_file
        assert get_runtime_paths().runtime_root == root
        assert get_runtime_paths().storage == root / "storage"
    finally:
        clear_runtime_paths_cache()


@pytest.mark.parametrize("value", ["relative/data", ""])
def test_runtime_root_rejects_invalid_production_configuration(
    tmp_path, monkeypatch, value
):
    from endoreg_db.config.env import EnvironmentValueError, get_runtime_root

    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.setenv("LX_RUNTIME_ROOT", value)
    config.load_runtime_environment(tmp_path)
    with pytest.raises(EnvironmentValueError, match="LX_RUNTIME_ROOT"):
        get_runtime_root()


def test_runtime_root_environment_wins_over_file_and_legacy_aliases(
    tmp_path, monkeypatch
):
    from endoreg_db.config.env import get_runtime_root

    root = tmp_path / "selected"
    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_dev")
    monkeypatch.setenv("LX_RUNTIME_ROOT", str(root))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "legacy"))
    monkeypatch.setenv("LX_ANNOTATE_ENCRYPTED_DATA_DIR", str(tmp_path / "legacy"))
    (tmp_path / ".env").write_text(f"LX_RUNTIME_ROOT={tmp_path / 'other'}\n")
    config.load_runtime_environment(tmp_path)
    assert get_runtime_root() == root


def test_legacy_root_does_not_supply_missing_production_root(tmp_path, monkeypatch):
    from endoreg_db.config.env import EnvironmentValueError, get_runtime_root

    monkeypatch.setenv("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
    monkeypatch.delenv("LX_RUNTIME_ROOT", raising=False)
    monkeypatch.setenv("LX_ANNOTATE_ENCRYPTED_DATA_DIR", str(tmp_path))
    config.load_runtime_environment(tmp_path)
    with pytest.raises(EnvironmentValueError, match="LX_RUNTIME_ROOT"):
        get_runtime_root()


def test_django_runtime_paths_use_endoreg_topology() -> None:
    from django.conf import settings
    from endoreg_db.utils.paths import get_runtime_paths

    paths = get_runtime_paths()
    assert settings.CONFIG_ROOT == paths.runtime_root / "config"
    assert not settings.CONFIG_ROOT.is_relative_to(paths.terminology)
    for setting, expected in {
        "PROTECTED_MEDIA_ROOT": paths.storage,
        "MEDIA_ROOT": paths.storage,
        "TERMINOLOGY_ROOT": paths.terminology,
        "STREAMABLE_VIDEO_ROOT": paths.streamable_videos_root,
        "STREAMABLE_RAW_VIDEO_ROOT": paths.streamable_videos_raw_media,
        "STREAMABLE_PROCESSED_VIDEO_ROOT": paths.streamable_videos_processed_media,
    }.items():
        assert getattr(settings, setting) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("", []),
        ('["api.example", "localhost"]', ["api.example", "localhost"]),
        ('"api.example"', ["api.example"]),
        ("('api.example', 'localhost')", ["api.example", "localhost"]),
        ("'single'", ["single"]),
        ("['unterminated'", ["['unterminated'"]),
        ("api.example, localhost,", ["api.example", "localhost"]),
    ],
)
def test_config_list_coercion_accepts_supported_runtime_formats(
    raw: str, expected: list[str]
) -> None:
    assert config._coerce_list(raw) == expected


def test_config_sources_preserve_priority_and_coerce_typed_fields() -> None:
    kwargs = config._config_kwargs_from_sources(
        [
            {
                "DJANGO_DEBUG": "yes",
                "DJANGO_ALLOWED_HOSTS": "api.example,localhost",
                "DJANGO_STATIC_ROOT": "/srv/static",
                "DJANGO_SECRET_KEY_FILE": "  ",
            },
            {
                "DJANGO_DEBUG": "false",
                "DJANGO_ALLOWED_HOSTS": "ignored.example",
            },
        ]
    )

    assert kwargs == {
        "secret_key_file": None,
        "debug": True,
        "allowed_hosts": ["api.example", "localhost"],
        "static_root": Path("/srv/static"),
    }


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ('export OIDC_RP_CLIENT_SECRET="oidc-secret"', "oidc-secret"),
        ("KEYCLOAK_CLIENT_SECRET='keycloak-secret'", "keycloak-secret"),
        ("unstructured-secret", "unstructured-secret"),
    ],
)
def test_keycloak_secret_file_accepts_supported_formats(
    monkeypatch, raw: str, expected: str
) -> None:
    monkeypatch.setattr(config, "_read_secret_file", lambda *_args: raw)

    assert config._read_keycloak_secret_file(Path("unused")) == expected


def test_keycloak_secret_file_rejects_empty_named_value(monkeypatch) -> None:
    monkeypatch.setattr(
        config,
        "_read_secret_file",
        lambda *_args: "OIDC_RP_CLIENT_SECRET=  ",
    )

    with pytest.raises(ValueError, match="contains an empty value"):
        config._read_keycloak_secret_file(Path("unused"))


def test_keycloak_secret_file_skips_comments_and_unrelated_keys(monkeypatch) -> None:
    monkeypatch.setattr(
        config,
        "_read_secret_file",
        lambda *_args: "# generated\nUNRELATED=value\nOIDC_RP_CLIENT_SECRET=selected",
    )

    assert config._read_keycloak_secret_file(Path("unused")) == "selected"


def test_env_file_parser_ignores_noise_and_handles_shell_values(monkeypatch) -> None:
    monkeypatch.setattr(
        Path,
        "read_text",
        lambda *_args, **_kwargs: (
            "# comment\n"
            "export FIRST='quoted value'\n"
            "no-assignment\n"
            " =ignored\n"
            "EMPTY=\n"
            "BROKEN='unterminated\n"
        ),
    )

    assert config._parse_env_file(Path("unused")) == {
        "FIRST": "quoted value",
        "EMPTY": "",
        "BROKEN": "'unterminated",
    }


def test_app_config_rejects_short_inline_secret(monkeypatch) -> None:
    # Managed secret files take precedence over inline values.
    for name in ("DJANGO_SIGNING_KEYRING_FILE", "DJANGO_SECRET_KEY_FILE"):
        monkeypatch.delenv(name, raising=False)
    with pytest.raises(ValueError, match="at least 32 characters"):
        config.AppConfig(secret_key="too-short")


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, None),
        (("a", "b"), ["a", "b"]),
        (7, 7),
        ("  ", []),
        ('"json-string"', ["json-string"]),
        ("['a', 'b']", ["a", "b"]),
        ("'single'", ["single"]),
        ("{malformed", ["{malformed"]),
    ],
)
def test_app_config_list_validator_handles_boundary_inputs(
    value: object, expected: object
) -> None:
    assert config.AppConfig.parse_list_settings(value) == expected


def test_default_allowed_hosts_honors_legacy_environment(monkeypatch) -> None:
    monkeypatch.setenv("ALLOWED_HOSTS", "api.example, localhost, ")
    assert config._default_allowed_hosts() == ["api.example", "localhost"]

    monkeypatch.delenv("ALLOWED_HOSTS")
    assert config._default_allowed_hosts() == [
        "lx-annotate.local",
        "localhost",
        "127.0.0.1",
        "[::1]",
    ]


@pytest.mark.parametrize(
    ("environment", "expected"),
    [
        ({"DJANGO_STATIC_ROOT": "/srv/explicit"}, Path("/srv/explicit")),
        (
            {"LX_RUNTIME_ROOT": "/srv/runtime/data"},
            Path("/srv/runtime/data/staticfiles"),
        ),
        ({"LX_RUNTIME_ROOT": "/srv/runtime"}, Path("/srv/runtime/staticfiles")),
    ],
)
def test_default_static_root_follows_runtime_path_precedence(
    monkeypatch, environment: dict[str, str], expected: Path
) -> None:
    from endoreg_db.utils.paths import clear_runtime_paths_cache

    for name in (
        "DJANGO_STATIC_ROOT",
        "LX_RUNTIME_ROOT",
        "LX_ANNOTATE_DATA_DIR",
        "LX_ANNOTATE_ENCRYPTED_DATA_DIR",
        "DATA_DIR",
    ):
        monkeypatch.delenv(name, raising=False)
    for name, value in environment.items():
        monkeypatch.setenv(name, value)

    clear_runtime_paths_cache()
    try:
        assert config._default_static_root() == expected
    finally:
        clear_runtime_paths_cache()


@pytest.mark.parametrize(
    "field", ["secret_key", "db_password", "keycloak_client_secret"]
)
@pytest.mark.parametrize("missing", [False, True])
def test_managed_secret_files_override_inline(tmp_path, monkeypatch, field, missing):
    for name in ("DJANGO_SIGNING_KEYRING_FILE", "DJANGO_SECRET_KEY_FILE"):
        monkeypatch.delenv(name, raising=False)
    credential = tmp_path / "credential"
    managed = "managed-credential-test-only-" * 3
    if not missing:
        credential.write_text(managed)
        credential.chmod(0o600)
    values = {field: "stale", f"{field}_file": credential}
    if missing:
        with pytest.raises(ValueError, match="private"):
            config.AppConfig.model_validate(values)
    else:
        resolved = config.AppConfig.model_validate(values)
        assert getattr(resolved, field) == managed
        assert managed not in repr(resolved)
        assert field not in resolved.model_dump()


@pytest.mark.parametrize("unsafe", ["public", "symlink"])
def test_managed_credentials_reject_unsafe_files(tmp_path, monkeypatch, unsafe):
    monkeypatch.delenv("DJANGO_SIGNING_KEYRING_FILE", raising=False)
    key = tmp_path / "key"
    key.write_text("managed-test-signing-secret-" * 3)
    key.chmod(0o644 if unsafe == "public" else 0o600)
    handle = key
    if unsafe == "symlink":
        handle = tmp_path / "link"
        handle.symlink_to(key)
    with pytest.raises(ValueError) as error:
        config.AppConfig(secret_key="stale-inline-secret-" * 3, secret_key_file=handle)
    assert "stale-inline-secret-" not in str(error.value)
    assert "managed-test-signing-secret-" not in str(error.value)


def test_registry_override_stays_within_runtime_root(tmp_path):
    from lx_annotate.settings.settings_base import _registry_file

    root = tmp_path / "runtime"
    root.mkdir()
    (root / "alias").symlink_to(tmp_path, target_is_directory=True)
    custom = root / "governed" / "site.json"
    assert _registry_file("", root) is None
    assert _registry_file(str(custom), root) == custom
    for invalid in ("site.json", str(tmp_path), str(root / "alias" / "registry.json")):
        with pytest.raises(ValueError, match="LX_DTYPES_KB_REGISTRY"):
            _registry_file(invalid, root)


def test_development_preserves_runtime_and_postgres_credentials(monkeypatch, tmp_path):
    import os
    import runpy
    import secrets

    from endoreg_db.utils.file_operations import atomic_write_file

    from lx_annotate.settings import settings_base

    for name in ("DJANGO_SECRET_KEY_FILE", "DJANGO_DB_PASSWORD_FILE"):
        path = atomic_write_file(
            destination=tmp_path / name,
            content=[secrets.token_hex(32).encode()],
            file_mode=0o600,
        )
        monkeypatch.setenv(name, str(path))
    monkeypatch.setenv("LX_RUNTIME_ROOT", str(tmp_path))
    monkeypatch.setenv("DJANGO_DB_ENGINE", "django.db.backends.postgresql")
    monkeypatch.setenv("DJANGO_DB_PORT", "5434")
    monkeypatch.setenv("DJANGO_DB_SSLMODE", "disable")
    monkeypatch.setenv("ENFORCE_AUTH", "0")
    resolved = config.load_config()
    monkeypatch.setattr(settings_base, "config", resolved)
    settings = runpy.run_module("lx_annotate.settings.settings_dev")
    assert settings["DJANGO_SALT"] == settings_base.DJANGO_SALT
    assert os.environ["LX_RUNTIME_ROOT"] == str(tmp_path)
    assert os.environ["DJANGO_SECRET_KEY_FILE"] == str(resolved.secret_key_file)
    assert os.environ["DJANGO_DB_PASSWORD_FILE"] == str(resolved.db_password_file)
    database = settings["DATABASES"]["default"]
    assert database["PASSWORD"] == resolved.db_password
    assert database["HOST"] == resolved.db_host
    assert database["USER"] == resolved.db_user
    assert database["NAME"] == resolved.db_name
    assert database["PORT"] == "5434"
    assert database["OPTIONS"] == {"sslmode": "disable"}
