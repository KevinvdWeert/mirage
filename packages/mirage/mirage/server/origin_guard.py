"""Refuse requests that a browser sends to the agent API from another website.

The LangGraph API has no login and listens on this computer. A browser on the
same computer reaches it too, so any open website could start or stop runs.
CORS does not prevent that: a ``text/plain`` request needs no permission and is
carried out even when the website may not read the answer.

Browsers name the website in the ``Origin`` header of every such request.
Mirage's own clients (web server, CLI, launcher, MCP) are programs and send none,
so a request with an origin is refused unless ``MIRAGE_ALLOWED_ORIGINS`` lists it.
"""

import os

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send
from starlette.websockets import WebSocketClose


def _allowed_origins() -> set[str]:
    configured = os.environ.get("MIRAGE_ALLOWED_ORIGINS", "")
    return {origin.strip().rstrip("/") for origin in configured.split(",") if origin.strip()}


class OriginGuardMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in {"http", "websocket"}:
            origin = Headers(scope=scope).get("origin")
            if origin is not None and origin not in _allowed_origins():
                if scope["type"] == "websocket":
                    await WebSocketClose(code=1008)(scope, receive, send)
                    return
                response = JSONResponse(
                    {"detail": "Requests from websites are not allowed."}, status_code=403
                )
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)
