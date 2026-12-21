from __future__ import annotations

from django.http import HttpRequest, HttpResponse
from django.http.response import HttpResponseBase
from django.urls import reverse
from django.utils.html import format_html
from mozilla_django_oidc.views import OIDCAuthenticationCallbackView
from requests.exceptions import ConnectionError, HTTPError, Timeout


class AuthenticationCallbackView(OIDCAuthenticationCallbackView):
    def dispatch(
        self, request: HttpRequest, *args: object, **kwargs: object
    ) -> HttpResponseBase:
        try:
            return super().dispatch(request, *args, **kwargs)
        except (HTTPError, ConnectionError, Timeout) as exc:
            # The provider exception can contain the entire token response.
            rejected = exc.response is not None and exc.response.status_code in (
                400,
                401,
            )
            return HttpResponse(
                format_html(
                    '<!doctype html><html lang="de"><meta charset="utf-8">'
                    "<title>Anmeldung fehlgeschlagen</title>"
                    "<p>Die Anmeldung konnte nicht abgeschlossen werden.</p>"
                    '<a href="{}">Erneut anmelden</a></html>',
                    reverse("oidc_authentication_init"),
                ),
                status=400 if rejected else 503,
                headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
            )
