import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.orm.exc import StaleDataError


class ApiError(Exception):
    """Raised anywhere in the app; rendered as {"error": {"code", "message", "details"}}."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,  # e.g. Retry-After on a 429
    ) -> None:
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details or {}
        self.headers = headers


def _body(code: str, message: str, details: Any = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details or {}}}


log = logging.getLogger(__name__)
# The agent heartbeat holds no secret (version, boot time, uptime, IP), and an agent only logs "HTTP 422":
# the server logs which field failed and the value, or a PC rejected for weeks can't be diagnosed (12-21).
LOG_VALUES = ("/api/v1/agent/heartbeat",)


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        body = _body(exc.code, exc.message, exc.details)
        return JSONResponse(status_code=exc.status, content=body, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        # Never echo submitted values back (they may be passwords).
        fields = [{"loc": list(e.get("loc", [])), "msg": e.get("msg", "")} for e in exc.errors()]
        names = sorted({str(f["loc"][-1]) for f in fields if f["loc"] and isinstance(f["loc"][-1], str)})
        msg = "ข้อมูลไม่ถูกต้อง" + (f" ({', '.join(names)})" if names else "")  # name the field, never the value
        if request.url.path in LOG_VALUES:
            bad = [(e.get("loc"), e.get("msg"), repr(e.get("input"))[:80]) for e in exc.errors()]
            who = request.client.host if request.client else "?"
            log.warning("422 %s from %s: %s", request.url.path, who, bad)
        return JSONResponse(status_code=422, content=_body("VALIDATION_ERROR", msg, {"fields": fields}))

    @app.exception_handler(StaleDataError)
    async def _stale(_: Request, exc: StaleDataError) -> JSONResponse:
        # a lost optimistic-lock race no service turned into a 409 itself (the session rolls back on close)
        return JSONResponse(
            status_code=409,
            content=_body("VERSION_CONFLICT", "มีผู้อื่นแก้ไขข้อมูลนี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่"),
        )

    @app.exception_handler(Exception)
    async def _unexpected(_: Request, exc: Exception) -> JSONResponse:
        # no stack trace to the browser (the server still logs it). This answer is made outside
        # every middleware, so it carries the security headers itself.
        from app.security import API_CSP, COMMON

        return JSONResponse(
            status_code=500,
            content=_body("INTERNAL_ERROR", "เกิดข้อผิดพลาดในระบบ — ลองใหม่อีกครั้ง หรือแจ้งทีม IT"),
            headers={**COMMON, "Content-Security-Policy": API_CSP},
        )
