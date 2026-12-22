from __future__ import annotations

from unittest.mock import patch

import pytest
from django.contrib.auth import SESSION_KEY
from django.contrib.sessions.backends.cache import SessionStore
from django.core.exceptions import SuspiciousOperation
from django.test import RequestFactory
from django.urls import resolve, reverse
from django.utils.crypto import get_random_string
from requests import Response
from requests.exceptions import HTTPError, Timeout

from lx_annotate.settings.oidc import oidc_scopes_with_center_groups


def test_oidc_scopes_request_keycloak_center_groups() -> None:
    assert (
        oidc_scopes_with_center_groups("openid email profile")
        == "openid email profile groups"
    )


def test_oidc_scopes_preserve_custom_scopes_without_duplicates() -> None:
    assert (
        oidc_scopes_with_center_groups("openid groups custom email")
        == "openid groups custom email profile"
    )


@pytest.mark.parametrize(
    ("provider_status", "status"), [(400, 400), (503, 503), (None, 503)]
)
def test_callback_provider_failure_requires_fresh_login(
    provider_status: int | None, status: int, caplog: pytest.LogCaptureFixture
) -> None:
    state, nonce, code = (get_random_string(32) for _ in range(3))
    callback = reverse("oidc_authentication_callback")
    view = resolve(callback).func
    request = RequestFactory().get(callback, {"code": code, "state": state})
    request.session = SessionStore()
    request.session["oidc_states"] = {state: {"nonce": nonce}}
    provider = Response()
    provider.status_code = provider_status or 0
    failure = HTTPError(code, response=provider) if provider_status else Timeout(code)
    with patch("django.contrib.auth.authenticate", side_effect=failure) as authenticate:
        response = view(request)
        assert response.status_code == status
        assert response["Cache-Control"] == "no-store"
        assert response["Referrer-Policy"] == "no-referrer"
        assert b'href="/oidc/authenticate/"' in response.content
        assert SESSION_KEY not in request.session
        assert state not in request.session["oidc_states"]
        for private in (code, state, nonce):
            assert private not in response.content.decode() + caplog.text
        with pytest.raises(SuspiciousOperation):
            view(request)
        authenticate.assert_called_once_with(
            request=request, nonce=nonce, code_verifier=None
        )
