"""Maintenance mode: while a restore swaps the database, the API refuses writes (503) and the
monitoring process pauses. Reads still work, so people can see why.

The switch is a file in the backup folder (`MAINTENANCE.json`) — every process sees it without the database,
which is the thing being swapped. It names the process that set it: if that process is gone (crashed), the
mode is over, so a failed restore can never leave the system read-only.
"""

import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.dbops import backups

MESSAGE = "ระบบกำลังกู้คืนฐานข้อมูล — ดูข้อมูลได้ แต่แก้ไขไม่ได้ชั่วคราว (ไม่กี่นาที)"
WRITES = {"POST", "PUT", "PATCH", "DELETE"}


def _file() -> Path:
    return backups.folder() / "MAINTENANCE.json"


def on(job_id: str) -> None:
    path = _file()
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"job": job_id, "since": datetime.now(UTC).isoformat(), "pid": os.getpid()}))
    tmp.replace(path)


def off() -> None:
    _file().unlink(missing_ok=True)


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def current() -> dict[str, Any] | None:
    """The maintenance in force, or None. A switch left by a process that died is cleared."""
    try:
        data: dict[str, Any] = json.loads(_file().read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(data.get("pid"), int) or not _alive(data["pid"]):
        off()
        return None
    return data


class MaintenanceGate:
    """API writes get 503 MAINTENANCE while the database is being swapped; everything else goes through."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] == "http"
            and scope.get("method") in WRITES
            and str(scope.get("path", "")).startswith("/api/")
            and current() is not None
        ):
            body = {"error": {"code": "MAINTENANCE", "message": MESSAGE, "details": {}}}
            await JSONResponse(body, status_code=503, headers={"Retry-After": "30"})(scope, receive, send)
            return
        await self.app(scope, receive, send)
