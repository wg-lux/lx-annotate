"""
Development settings.
"""

from __future__ import annotations

import os
import secrets
from typing import Any

from lx_annotate.settings.oidc import oidc_scopes_with_center_groups

from . import settings_base as base
from .settings_base import *  # noqa: F403

# Daphne supplies the WebSocket-capable development runserver for embedded analytics.
INSTALLED_APPS = ["daphne", *base.INSTALLED_APPS]
ASGI_APPLICATION = "lx_annotate.asgi.application"

DJANGO_SALT = str(secrets.token_hex(32).encode("ascii"))

REST_FRAMEWORK = base.REST_FRAMEWORK.copy()
MIDDLEWARE = base.MIDDLEWARE.copy()

DATABASES: dict[str, dict[str, Any]] = {
    "default": {
        "ENGINE": base.config.db_engine,
        "NAME": base.config.db_name,
        "USER": base.config.db_user,
        "PASSWORD": base.config.db_password,
        "HOST": base.config.db_host,
        "PORT": base.config.db_port,
    },
}
if base.config.db_engine.startswith("django.db.backends.postgresql"):
    DATABASES["default"]["OPTIONS"] = {"sslmode": base.config.db_sslmode}

# -----------------------------------------------------------------------------
# 1. CORE OVERRIDES
DEBUG = True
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

# 4. AUTHENTICATION TOGGLE (Dev Convenience)
ENFORCE_AUTH = os.getenv("ENFORCE_AUTH", "0") == "1"

# 5. TERMINOLOGY ROOT PROVISIONING
TERMINOLOGY_AUTO_PROVISION = base.TERMINOLOGY_AUTO_PROVISION
TERMINOLOGY_ROOT = base.TERMINOLOGY_ROOT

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
        OIDC_RP_CLIENT_SECRET = KEYCLOAK.OIDC_RP_CLIENT_SECRET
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
        import os

        print("OIDC_RP_CLIENT_ID =", os.getenv("OIDC_RP_CLIENT_ID"))
        print(
            "OIDC_OP_TOKEN_ENDPOINT =",
            os.getenv("OIDC_OP_TOKEN_ENDPOINT") or OIDC_OP_TOKEN_ENDPOINT,
        )
        print("OIDC_RP_CLIENT_SECRET set? =", bool(os.getenv("OIDC_RP_CLIENT_SECRET")))

    except ImportError:
        print(
            "⚠️  WARNING: endoreg_db Keycloak integration is not installed in the "
            "active environment, falling back to basic auth",
        )
else:
    print("🔓 AUTH: DISABLED (Open Access)")
    REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] = [
        "rest_framework.permissions.AllowAny",
    ]

print("🚀 DEV SETTINGS LOADED")
