"""Blank templates and bulk imports: `GET /bulk/{kind}/template`, `POST /bulk/{kind}?commit=`.

Each kind names the module's own input model and create service, so a row is checked and saved as the
module's form would; the permission is the module's create permission.
"""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.api import sites as sites_api
from app.auth.deps import require_perm
from app.auth.permissions import has_perm
from app.db import get_db
from app.errors import ApiError
from app.models import Site, User
from app.services import bulk
from app.services import sites as sites_svc
from app.services.bulk import Col, Kind

router = APIRouter(prefix="/bulk", tags=["bulk"])
DB = Annotated[Session, Depends(get_db)]
Signed = Annotated[User, Depends(require_perm("view"))]
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

SITE_KIND = {"construction": "ไซต์ก่อสร้าง", "branch": "สำนักงานสาขา", "warehouse": "โกดัง", "other": "อื่น ๆ"}

SITES = Kind(
    "sites",
    "ไซต์งาน",
    "site.manage",
    (
        Col(
            "code",
            "รหัสไซต์",
            ("code", "รหัส"),
            True,
            sample="ตัวอย่าง-01",
            text=True,
            note="ตัวอักษรอังกฤษ ตัวเลข และ - ไม่เกิน 16 ตัว (ไม่ซ้ำกับไซต์ที่มี)",
        ),
        Col("name", "ชื่อไซต์", ("name", "ชื่อ"), True, sample="ไซต์ก่อสร้างตัวอย่าง"),
        Col(
            "kind",
            "ประเภท",
            ("kind", "ประเภทไซต์"),
            choices=SITE_KIND,
            sample="ไซต์ก่อสร้าง",
            note="สำนักงานใหญ่มีแห่งเดียว นำเข้าไม่ได้",
        ),
        Col(
            "province_code",
            "รหัสจังหวัด",
            ("province", "จังหวัด", "province code"),
            sample="21",
            text=True,
            note="รหัส 2 หลักของกรมการปกครอง เช่น 10 กรุงเทพฯ · 20 ชลบุรี · 21 ระยอง",
        ),
        Col("address", "ที่อยู่", ("address",), sample="ถนนตัวอย่าง ตำบลตัวอย่าง"),
        Col("lat", "ละติจูด", ("lat", "latitude"), sample=12.68, note="ใส่คู่กับลองจิจูด หรือเว้นว่างทั้งคู่"),
        Col("lon", "ลองจิจูด", ("lon", "lng", "longitude"), sample=101.27),
        Col("contact_name", "ผู้ติดต่อ", ("contact", "contact name"), sample="SOMCHAI JAIDEE"),
        Col(
            "contact_phone",
            "เบอร์ผู้ติดต่อ",
            ("phone", "contact phone", "เบอร์โทร"),
            sample="081-234-5678",
            text=True,
        ),
        Col("opened_on", "วันที่เปิดไซต์", ("opened on", "วันเปิด"), sample=date(2026, 3, 1)),
        Col("notes", "หมายเหตุ", ("notes", "note")),
    ),
    sites_api.SiteIn,
    sites_svc.create,
    lambda db, b: db.scalar(select(Site.id).where(func.upper(Site.code) == b["code"].upper())) is not None,
    same=lambda b: (b["code"].upper(),),
    label=lambda b: " · ".join(str(x) for x in (b.get("code"), b.get("name")) if x),
)


KINDS = {k.key: k for k in (SITES,)}


class RowOut(BaseModel):
    row: int
    status: str
    label: str
    problems: list[str]


class ReportOut(BaseModel):
    new: int
    exists: int
    errors: int
    created: int
    unknown_headers: list[str]
    missing: list[str]
    backup: str | None
    rows: list[RowOut]


def _kind(name: str, user: User) -> Kind:
    k = KINDS.get(name)
    if k is None:
        raise ApiError(404, "NOT_FOUND", "ไม่มีการนำเข้าแบบนี้")
    if not has_perm(user.role, k.perm):
        raise ApiError(403, "FORBIDDEN", "ไม่มีสิทธิ์นำเข้าข้อมูลนี้")
    return k


@router.get("/{kind}/template")
def download_template(kind: str, db: DB, user: Signed) -> Response:
    k = _kind(kind, user)
    return Response(
        bulk.template(k, db),
        media_type=XLSX,
        headers={
            "Content-Disposition": f'attachment; filename="template-{k.key}.xlsx"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/{kind}", response_model=ReportOut)
async def import_file(kind: str, request: Request, db: DB, user: Signed, commit: bool = False) -> ReportOut:
    """Raw .xlsx body (≤ 5 MB). `commit=false` (default) only says what it would do."""
    k = _kind(kind, user)
    if k.model is None:
        raise ApiError(404, "NOT_FOUND", "นำเข้าข้อมูลนี้ที่หน้าของโมดูลเอง")
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > bulk.MAX_BYTES:
        raise ApiError(413, "FILE_TOO_LARGE", "ไฟล์ใหญ่เกิน 5 MB")
    buf = bytearray()
    async for part in request.stream():
        buf += part
        if len(buf) > bulk.MAX_BYTES:
            raise ApiError(413, "FILE_TOO_LARGE", "ไฟล์ใหญ่เกิน 5 MB")
    rep = await run_in_threadpool(bulk.run, db, k, bytes(buf), user, commit)
    return ReportOut(
        new=rep.count("new"),
        exists=rep.count("exists"),
        errors=rep.count("error"),
        created=rep.created,
        unknown_headers=rep.unknown_headers,
        missing=rep.missing,
        backup=rep.backup,
        rows=[RowOut(row=r.row, status=r.status, label=r.label, problems=r.problems) for r in rep.rows],
    )
