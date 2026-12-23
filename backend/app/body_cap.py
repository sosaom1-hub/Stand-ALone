"""q-body-cap: one cap for every API request body (settings.body_max_bytes), declared or streamed.

The raw uploads below read their own body with their own, larger cap (5-20 MB): they are left to it. A test
walks app/api for routes that read their own body, so a new upload cannot be forgotten here."""

import re

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import get_settings

EXEMPT = re.compile(
    r"^/api/v1/("
    r"bulk/[^/]+|import/assets|org/import/preview|repairs/import"
    r"|form-docs/[^/]+/files|ma/rounds/[^/]+/scans|floors/[^/]+/plan-image"
    r"|repairs/[^/]+/files|software/[^/]+/files|server-room-checks/rounds/[^/]+/files"
    r"|admin/bcp/drills/[^/]+/files|tracks/[^/]+/files"
    r")$"
)
WITH_BODY = frozenset({"POST", "PUT", "PATCH", "DELETE"})


class BodyCap:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = str(scope.get("path", ""))
        if (
            scope["type"] != "http"
            or scope.get("method") not in WITH_BODY
            or not path.startswith("/api/")
            or EXEMPT.match(path)
        ):
            await self.app(scope, receive, send)
            return
        cap = get_settings().body_max_bytes
        declared = dict(scope.get("headers") or []).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > cap:
            await self._refuse(cap, scope, receive, send)
            return
        # read the (small) body here, counting: a body without a length is held to the same cap
        held: list[Message] = []
        size = 0
        while True:
            message = await receive()
            held.append(message)
            if message["type"] != "http.request":
                break
            size += len(message.get("body", b""))
            if size > cap:
                await self._refuse(cap, scope, receive, send)
                return
            if not message.get("more_body", False):
                break

        async def replay() -> Message:
            return held.pop(0) if held else await receive()

        await self.app(scope, replay, send)

    @staticmethod
    async def _refuse(cap: int, scope: Scope, receive: Receive, send: Send) -> None:
        mb = cap / (1024 * 1024)
        body = {"error": {"code": "BODY_TOO_LARGE", "message": f"ข้อมูลที่ส่งมาใหญ่เกิน {mb:g} MB", "details": {}}}
        await JSONResponse(body, status_code=413)(scope, receive, send)
