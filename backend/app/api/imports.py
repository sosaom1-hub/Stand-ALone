import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.auth.deps import require_perm
from app.db import get_db
from app.errors import ApiError
from app.importer import template
from app.models import User
from app.schemas.imports import ImportCommit, ImportJobOut
from app.services import imports as svc

router = APIRouter(prefix="/import", tags=["import"])
DB = Annotated[Session, Depends(get_db)]
Importer = Annotated[User, Depends(require_perm("data.import"))]
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


async def _read_limited(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > svc.MAX_BYTES:
        raise ApiError(413, "FILE_TOO_LARGE", "ไฟล์ใหญ่เกิน 20MB")
    buf = bytearray()
    async for part in request.stream():
        buf += part
        if len(buf) > svc.MAX_BYTES:
            raise ApiError(413, "FILE_TOO_LARGE", "ไฟล์ใหญ่เกิน 20MB")
    return bytes(buf)


@router.post("/assets", response_model=ImportJobOut, status_code=201)
async def upload_register(
    request: Request, db: DB, user: Importer, dry_run: Annotated[bool, Query()] = True
) -> ImportJobOut:
    """Raw .xlsx body (≤ 20MB), optional X-Filename header. Always a dry-run: nothing is written to assets."""
    if not dry_run:
        raise ApiError(422, "DRY_RUN_FIRST", "ต้องตรวจ (dry-run) ก่อน แล้วยืนยันด้วย /import/{job}/commit")
    data = await _read_limited(request)
    fn = request.headers.get("x-filename")
    return await run_in_threadpool(
        lambda: ImportJobOut.of(svc.dry_run(db, data, fn, user))
    )  # PF.2: .of reads rows


@router.get("/template")
def download_template(_: Importer, kind: Literal["demo", "blank"] = "demo") -> Response:
    """A starter FM-IT-01-01: the demo (sample rows + expected outcome, dry-run only) or headers only."""
    name = "FM-IT-01-01-demo.xlsx" if kind == "demo" else "FM-IT-01-01-template.xlsx"
    return Response(
        template.workbook(demo=kind == "demo"),
        media_type=XLSX,
        headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
    )


@router.get("/{job_id}", response_model=ImportJobOut)
def get_job(
    job_id: uuid.UUID,
    db: DB,
    _: Importer,
    format: Literal["json", "xlsx"] = "json",  # noqa: A002
) -> ImportJobOut | Response:
    job = svc.get(db, job_id)
    if format == "xlsx":
        return Response(
            svc.report_xlsx(job),
            media_type=XLSX,
            headers={"Content-Disposition": f'attachment; filename="import-report-{job.id.hex[:8]}.xlsx"'},
        )
    return ImportJobOut.of(job)


@router.post("/{job_id}/commit", response_model=ImportJobOut)
def commit_job(job_id: uuid.UUID, body: ImportCommit, db: DB, user: Importer) -> ImportJobOut:
    return ImportJobOut.of(svc.commit(db, job_id, body.include, user))
