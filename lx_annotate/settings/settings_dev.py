"""
Development settings.
"""

from __future__ import annotations

import os
from typing import Any

from endoreg_db.config.env import env_bool

from lx_annotate.settings.oidc import oidc_scopes_with_center_groups

from . import settings_base as base
from .settings_base import *  # noqa: F403

# Daphne supplies the WebSocket-capable development runserver for embedded analytics.
INSTALLED_APPS = ["daphne", *base.INSTALLED_APPS]
ASGI_APPLICATION = "lx_annotate.asgi.application"

REST_FRAMEWORK = base.REST_FRAMEWORK.copy()
MIDDLEWARE = base.MIDDLEWARE.copy()

_default_database: dict[str, Any] = {
    "ENGINE": base.config.db_engine,
    "NAME": base.config.db_name,
    "USER": base.config.db_user,
    "PASSWORD": base.config.db_password,
    "HOST": base.config.db_host,
    "PORT": base.config.db_port,
}
if base.config.db_engine.startswith("django.db.backends.postgresql"):
    _default_database["OPTIONS"] = {"sslmode": base.config.db_sslmode}
DATABASES = {"default": _default_database}

# -----------------------------------------------------------------------------
# 1. CORE OVERRIDES
# Login is required unless it is explicitly disabled for local synthetic data.
ENFORCE_AUTH = env_bool("ENFORCE_AUTH", True)
# EndoReg skips role checks if either debug source is true, so enforced login
# must turn off both to exercise real permissions.
DEBUG = not ENFORCE_AUTH
if ENFORCE_AUTH:
    os.environ["DJANGO_DEBUG"] = "False"
ALLOWED_HOSTS = ["*"]

# 2. VITE (Built Assets)
DJANGO_VITE = {
    "default": {
        "dev_mode": False,
        "static_url_prefix": "",
        "manifest_path": os.path.join(base.STATIC_ROOT, ".vite", "manifest.json"),
    },
}

# 3. CORS & SECURITY (Relaxed)
CORS_ALLOW_ALL_ORIGINS = True
CORS_ALLOW_CREDENTIALS = True
CSRF_TRUSTED_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"]

# 4. TERMINOLOGY ROOT PROVISIONING
TERMINOLOGY_AUTO_PROVISION = base.TERMINOLOGY_AUTO_PROVISION
TERMINOLOGY_ROOT = base.TERMINOLOGY_ROOT

# 5. AUTHENTICATION
if ENFORCE_AUTH:
    print("🔒 AUTH: ENFORCED (Keycloak Mock/Real)")
    try:
        from endoreg_db.config.settings import keycloak as KEYCLOAK

        INSTALLED_APPS.extend(KEYCLOAK.EXTRA_INSTALLED_APPS)
        MIDDLEWARE.extend(KEYCLOAK.EXTRA_MIDDLEWARE)

        LOGIN_URL = KEYCLOAK.LOGIN_URL
        LOGIN_REDIRECT_URL = KEYCLOAK.LOGIN_REDIRECT_URL
        LOGOUT_REDIRECT_URL = KEYCLOAK.LOGOUT_REDIRECT_URL

        # OIDC Configs
        KEYCLOAK_BASE_URL = KEYCLOAK.KEYCLOAK_BASE_URL
        KEYCLOAK_REALM = KEYCLOAK.KEYCLOAK_REALM
        OIDC_RP_CLIENT_ID = KEYCLOAK.OIDC_RP_CLIENT_ID
        # AppConfig also resolves DJANGO_KEYCLOAK_CLIENT_SECRET_FILE.
        OIDC_RP_CLIENT_SECRET = (
            base.config.keycloak_client_secret or KEYCLOAK.OIDC_RP_CLIENT_SECRET
        )
        OIDC_OP_DISCOVERY_ENDPOINT = KEYCLOAK.OIDC_OP_DISCOVERY_ENDPOINT
        OIDC_OP_AUTHORIZATION_ENDPOINT = KEYCLOAK.OIDC_OP_AUTHORIZATION_ENDPOINT
        OIDC_OP_TOKEN_ENDPOINT = KEYCLOAK.OIDC_OP_TOKEN_ENDPOINT
        OIDC_OP_USER_ENDPOINT = KEYCLOAK.OIDC_OP_USER_ENDPOINT
        OIDC_OP_JWKS_ENDPOINT = KEYCLOAK.OIDC_OP_JWKS_ENDPOINT
        OIDC_RP_SCOPES = oidc_scopes_with_center_groups(KEYCLOAK.OIDC_RP_SCOPES)
        OIDC_RP_SIGN_ALGO = KEYCLOAK.OIDC_RP_SIGN_ALGO
        OIDC_OP_LOGOUT_ENDPOINT = KEYCLOAK.OIDC_OP_LOGOUT_ENDPOINT

        AUTHENTICATION_BACKENDS = KEYCLOAK.AUTHENTICATION_BACKENDS
        REST_FRAMEWORK["DEFAULT_AUTHENTICATION_CLASSES"] = (
            KEYCLOAK.REST_FRAMEWORK_DEFAULT_AUTH
        )
        REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] = [
            "rest_framework.permissions.IsAuthenticated",
            "endoreg_db.authz.permissions.PolicyPermission",
        ]
        print("OIDC_RP_CLIENT_ID =", OIDC_RP_CLIENT_ID)
        print("OIDC_OP_TOKEN_ENDPOINT =", OIDC_OP_TOKEN_ENDPOINT)
        print("OIDC_RP_CLIENT_SECRET set? =", bool(OIDC_RP_CLIENT_SECRET))

    except ImportError as e:
        raise RuntimeError("Development Keycloak integration failed to load") from e
else:
    print("🔓 AUTH: DISABLED (Open Access)")
    REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] = [
        "rest_framework.permissions.AllowAny",
    ]

print("🚀 DEV SETTINGS LOADED")
