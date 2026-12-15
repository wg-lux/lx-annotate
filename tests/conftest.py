from __future__ import annotations

import base64
import os
from collections.abc import Iterator
from copy import deepcopy

import pytest


@pytest.fixture(scope="session")
def django_db_modify_db_settings(
    postgresql_proc,
    django_db_modify_db_settings_parallel_suffix,
) -> None:
    """Connect Django to pytest-postgresql's temporary server.

    pytest-postgresql owns the server process.
    pytest-django still owns database creation, migrations, and teardown.
    """
    from django.conf import settings
    from django.db import connections

    database = settings.DATABASES["default"]

    if database["ENGINE"] != "django.db.backends.postgresql":
        raise RuntimeError(
            "The temporary PostgreSQL fixture requires PostgreSQL test settings."
        )

    # Avoid keeping a connection opened with earlier configuration.
    connections.close_all()

    # Update the existing dictionary in place. Do not replace TEST["NAME"]:
    # pytest-django's parallel-suffix fixture may already have adjusted it.
    database.update(
        {
            "NAME": "lx_test",
            "USER": postgresql_proc.user,
            "PASSWORD": postgresql_proc.password or "",
            "HOST": postgresql_proc.host,
            "PORT": str(postgresql_proc.port),
        }
    )

    receiver = deepcopy(database)
    receiver["TEST"]["NAME"] = f"{database['TEST']['NAME']}_hub"
    settings.DATABASES["hub_receiver"] = receiver


@pytest.fixture
def eager_segment_expansion(settings):
    settings.CELERY_TASK_ALWAYS_EAGER = True
    settings.CELERY_TASK_EAGER_PROPAGATES = True


@pytest.fixture(scope="session")
def packaged_registry():
    """Hydrate the test root configured before Django imports any API routes."""
    from lx_dtypes.terminology.terminology_loader import hydrate_shipped_terminology

    return hydrate_shipped_terminology()


def pytest_configure(config):
    #
    os.environ["DJANGO_SETTINGS_MODULE"] = "lx_annotate.settings.settings_test"


@pytest.fixture
def master_key(monkeypatch, tmp_path) -> Iterator[bytes]:
    """Use the production private-file contract with disposable test material."""
    from endoreg_db.utils.file_operations import atomic_write_file, safe_unlink_file

    key = os.urandom(32)
    key_file = tmp_path / "master.key"
    atomic_write_file(
        destination=key_file,
        content=(base64.urlsafe_b64encode(key),),
        file_mode=0o600,
    )
    monkeypatch.delenv("LX_ANNOTATE_MASTER_KEY", raising=False)
    monkeypatch.delenv("LX_ANNOTATE_MASTER_KEYRING_FILE", raising=False)
    monkeypatch.setenv("LX_ANNOTATE_MASTER_KEY_FILE", str(key_file))
    try:
        yield key
    finally:
        safe_unlink_file(key_file)
