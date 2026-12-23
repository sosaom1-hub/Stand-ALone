"""Security headers on every response (Task 20) and the built frontend served under a strict CSP.

- The API never returns pages: its CSP allows nothing.
- The app (Vite builds it into `app/static`) loads only from this origin: no inline script/style, no eval.
  Styles are set through the CSSOM (CR.6), the theme bootstrap is `/theme.js`; data:/blob: images are the
  decor thumbnails and downloads. The e2e dev server uses the same policy (frontend/vite.config.ts).
- `/api/docs` (Swagger UI, loads from its CDN) gets no CSP; it is a developer aid.
"""

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

API_CSP = "default-src 'none'; frame-ancestors 'none'"
APP_CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; "
    "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
)
COMMON = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    # stocktake scans with the phone's camera app (a URL).
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
}


class SecurityHeaders:
    """Pure ASGI (works with streamed downloads); never overrides a header a route set itself."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        docs = str(scope.get("path", "")).startswith("/api/docs")

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for k, v in COMMON.items():
                    headers.setdefault(k, v)
                if not docs:
                    page = headers.get("content-type", "").startswith("text/html")
                    headers.setdefault("Content-Security-Policy", APP_CSP if page else API_CSP)
            await send(message)

        await self.app(scope, receive, send_with_headers)


class BuiltApp:
    """The built frontend for whatever no route answered: a GET/HEAD outside `/api` that would be a 404 gets
    the file, or `index.html` (the app routes itself: /floors/1…). API 404s stay JSON; routes win."""

    def __init__(self, app: ASGIApp, root: Path) -> None:
        self.app = app
        self.root = root.resolve()
        self.index = self.root / "index.html"

    def _response(self, path: str) -> FileResponse:
        rel = path.lstrip("/")
        f = (self.root / rel).resolve()
        if rel and f.is_relative_to(self.root) and f.is_file() and f != self.index:
            hashed = rel.startswith("assets/")  # Vite's file names change with their content
            cache = "public, max-age=31536000, immutable" if hashed else "no-cache"
            return FileResponse(f, headers={"Cache-Control": cache})
        return FileResponse(self.index, headers={"Cache-Control": "no-cache"})

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = str(scope.get("path", ""))
        page = (
            scope["type"] == "http"
            and scope.get("method") in ("GET", "HEAD")
            and path != "/api"
            and not path.startswith("/api/")
        )
        if not page:
            await self.app(scope, receive, send)
            return
        missed = False

        async def unless_missing(message: Message) -> None:
            nonlocal missed
            if message["type"] == "http.response.start" and message["status"] == 404:
                missed = True
            if not missed:
                await send(message)

        await self.app(scope, receive, unless_missing)
        if missed:
            await self._response(path)(scope, receive, send)


def serve_app(app: FastAPI, static_dir: Path) -> None:
    """Serve the built frontend when there is one (`npm run build` writes it)."""
    if (static_dir / "index.html").is_file():
        app.add_middleware(BuiltApp, root=static_dir)
