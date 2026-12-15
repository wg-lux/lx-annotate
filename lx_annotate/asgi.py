"""Serve the clinical application and same-origin Streamlit reports under Daphne."""

from __future__ import annotations

import os
from functools import cache
from io import BytesIO
from pathlib import Path
from typing import cast

from asgiref.sync import sync_to_async
from django.core.asgi import get_asgi_application
from django.core.exceptions import DisallowedHost
from starlette.responses import PlainTextResponse
from starlette.routing import Mount, Router
from starlette.types import ASGIApp, Receive, Scope, Send

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "lx_annotate.settings.settings_prod")
django_app = get_asgi_application()


@sync_to_async
def _authenticated(scope: Scope) -> bool:
    from django.conf import settings
    from django.contrib.auth import get_user
    from django.contrib.sessions.middleware import SessionMiddleware
    from django.db import close_old_connections

    request, _ = django_app.create_request({**scope, "method": "GET"}, BytesIO())
    if request is None:
        return False
    try:
        host = request.get_host()
    except DisallowedHost:
        return False
    secure = request.is_secure() or scope.get("scheme") == "wss"
    if settings.SECURE_SSL_REDIRECT and not secure:
        return False
    if scope["type"] == "websocket":
        scheme = "https" if secure else "http"
        if request.headers.get("Origin") != f"{scheme}://{host}":
            return False
    SessionMiddleware(django_app.get_response).process_request(request)
    close_old_connections()
    try:
        return get_user(request).is_authenticated
    finally:
        close_old_connections()


async def analytics(scope: Scope, receive: Receive, send: Send) -> None:
    if not await _authenticated(scope):
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
        else:
            await PlainTextResponse("Anmeldung erforderlich.", status_code=403)(
                scope, receive, send
            )
        return

    await _streamlit()(scope, receive, send)


@cache
def _streamlit():
    from streamlit import App, config

    config.set_option("browser.gatherUsageStats", False)
    config.set_option("server.disconnectedSessionTTL", 0)
    config.set_option("server.fileWatcherType", "none")
    config.set_option("client.toolbarMode", "minimal")
    config.set_option("client.showErrorDetails", "none")
    return App(Path(__file__).with_name("analytics.py"))


# Django emits ASGI message dictionaries, though its stubs declare them as Mapping.
application = Router(
    routes=[Mount("/analytics", app=analytics)], default=cast(ASGIApp, django_app)
)
