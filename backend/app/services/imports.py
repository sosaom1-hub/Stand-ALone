"""FM-IT-01-01 import: upload → dry-run report → commit once, in one transaction.

The system is the master copy: a serial already in the database is never overwritten — the dry-run
shows how the file differs, and the commit only adds serials that are new.
"""

import hashlib
import io
import ipaddress
import uuid
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import openpyxl  # type: ignore[import-untyped]
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import storage
from app.config import get_settings
from app.dbops import backups
from app.errors import ApiError
from app.importer import Item, Plan, build_plan, read_xlsx
from app.importer.template import is_demo
from app.importer.values import BadValue
from app.models import Asset, AssetType, ImportJob, User
from app.services import assets, placement
from app.services.plan_images import clean_filename

MAX_BYTES = 20 * 1024 * 1024
COLUMNS = {  # Asset column → max length (strings are cut, never rejected: the register is hand-typed)
    "vendor": 100,
    "model": 200,
    "serial_no": 100,
    "service_tag": 100,
    "asset_code": 64,
    "hostname": 253,
    "custodian": 200,
    "invoice_no": 100,
    "notes": 5000,
}
OTHER_FIELDS = ("warranty_end", "purchase_date", "purchase_price", "invoice_date")


def _dir() -> Path:
    d = Path(get_settings().import_dir)
    d.mkdir(parents=True, exist_ok=True)
    return d


def _file(sha: str) -> Path:
    return _dir() / f"{sha}.xlsx"


def _get(db: Session, job_id: uuid.UUID) -> ImportJob:
    job = db.get(ImportJob, job_id)
    if job is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบงานนำเข้า")
    return job


def _already(db: Session, sha: str) -> ImportJob | None:
    return db.scalar(select(ImportJob).where(ImportJob.sha256 == sha, ImportJob.status == "committed"))


def _plan(data: bytes) -> Plan:
    try:
        return build_plan(read_xlsx(data))
    except BadValue as e:
        raise ApiError(422, "NOT_XLSX", str(e)) from None
    except Exception:  # a damaged or password-protected workbook
        raise ApiError(
            422, "NOT_XLSX", "เปิดไฟล์ไม่ได้ — ต้องเป็น .xlsx ที่บันทึกจาก Excel (หรือ Save As 'CSV UTF-8')"
        ) from None


def _existing(db: Session, keys: list[str]) -> dict[str, Asset]:
    rows = db.scalars(select(Asset).where(func.upper(Asset.serial_no).in_(keys))).unique()
    return {(a.serial_no or "").upper(): a for a in rows}


def _diffs(item: Item, a: Asset) -> list[dict[str, str]]:
    out = []
    for k, v in item.fields.items():
        cur = getattr(a, k, None)
        if cur is not None and str(cur) != str(v):
            out.append({"field": k, "system": str(cur), "file": str(v)})
        elif cur is None:
            out.append({"field": k, "system": "", "file": str(v)})
    return out


def _report(db: Session, plan: Plan) -> dict[str, Any]:
    existing = _existing(db, [i.key for i in plan.items])
    items = []
    for i in plan.items:
        a = existing.get(i.key)
        action = "exists" if a else "review" if i.review else "create"
        items.append(
            {
                "key": i.key,
                "name": i.name,
                "type_code": i.type_code,
                "is_asset": i.is_asset,
                "lifecycle": i.lifecycle,
                "site": i.site,
                "store": i.store,
                "start_floor": i.floor_level,
                "source": i.extra["source"],
                "review": i.review,
                "followups": i.followups,
                "action": action,
                "diffs": _diffs(i, a) if a else [],
            }
        )
    totals = {k: sum(1 for x in items if x["action"] == k) for k in ("create", "review", "exists")}
    summary = [{"sheet": k, **asdict(v)} for k, v in plan.summary.items()]  # list: JSONB drops key order
    for k in ("skipped_offsite", "skipped", "errors"):
        totals[k] = sum(s[k] for s in summary)
    return {
        "summary": summary,
        "totals": totals,
        "items": items,
        "conflicts": [asdict(c) for c in plan.conflicts],
        "issues": [asdict(x) for x in plan.issues],
    }


def dry_run(db: Session, data: bytes, filename: str | None, user: User) -> ImportJob:
    if len(data) > MAX_BYTES:
        raise ApiError(413, "FILE_TOO_LARGE", "ไฟล์ใหญ่เกิน 20MB")
    sha = hashlib.sha256(data).hexdigest()
    done = _already(db, sha)
    if done is not None:
        raise ApiError(409, "ALREADY_IMPORTED", "ไฟล์นี้นำเข้าไปแล้ว", {"job_id": str(done.id)})
    plan = _plan(data)
    target = _file(sha)
    if not target.exists():
        storage.write(target, data)  # encrypted when there is a key file
    name = clean_filename(filename) if filename else "FM-IT-01-01.xlsx"
    job = ImportJob(id=uuid.uuid4(), filename=name, sha256=sha, size_bytes=len(data), created_by=user.id)
    job.report = _report(db, plan)
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


def get(db: Session, job_id: uuid.UUID) -> ImportJob:
    return _get(db, job_id)


def _create_asset(db: Session, item: Item, sha: str, user: User, types: set[str], codes: set[str]) -> Asset:
    f = dict(item.fields)
    extra: dict[str, Any] = {k: v for k, v in item.extra.items() if k != "source"}
    extra["source"] = [{**s, "file_sha256": sha} for s in item.extra["source"]]
    if item.store:
        extra["store"] = True
    if item.followups:
        extra["followups"] = item.followups
    if item.floor_level:
        extra["start_floor"] = item.floor_level
    code = f.get("asset_code")
    if code and code in codes:  # already held by an asset in the system: keep it aside, never move it
        extra["shared_asset_code"] = f.pop("asset_code")
    elif code:
        codes.add(code)
    ip = f.pop("ip_address", None)
    if ip:
        try:
            f["ip_address"] = str(ipaddress.ip_address(ip))
        except ValueError:
            extra["ip_note"] = ip
    a = Asset(
        id=uuid.uuid4(),
        name=item.name[:200],
        type_code=item.type_code if item.type_code in types else "other",
        lifecycle=item.lifecycle,
        is_asset=item.is_asset,
        extra=extra,
        created_by_id=user.id,
        updated_by_id=user.id,
        **{k: str(v)[:n] for k, n in COLUMNS.items() if (v := f.get(k)) is not None},
        **{k: f[k] for k in OTHER_FIELDS if f.get(k) is not None},
        **({"ip_address": f["ip_address"]} if "ip_address" in f else {}),
    )
    db.add(a)
    t = db.get(AssetType, a.type_code)
    if t is not None:
        placement.ensure_rack_row(db, a, t, None)
    assets._event(db, a, "imported", user, after={"source": extra["source"]})
    return a


def backup(db: Session, user: User | None = None) -> str:
    """pg_dump before an import writes; it shows in the Admin backup list like any other."""
    try:
        b = backups.create(db.get_bind().engine, "pre-import", by=user.display_name if user else None)
    except backups.BackupFailed:
        raise ApiError(500, "BACKUP_FAILED", "สำรองฐานข้อมูลไม่สำเร็จ จึงยังไม่นำเข้า — ไม่มีข้อมูลใดถูกบันทึก") from None
    return b.file


def commit(db: Session, job_id: uuid.UUID, include: list[str], user: User) -> ImportJob:
    job = _get(db, job_id)
    if job.status == "committed":
        raise ApiError(409, "ALREADY_COMMITTED", "งานนำเข้านี้ยืนยันไปแล้ว")
    if _already(db, job.sha256) is not None:
        raise ApiError(409, "ALREADY_IMPORTED", "ไฟล์นี้นำเข้าไปแล้ว")
    path = _file(job.sha256)
    if not path.exists():
        raise ApiError(409, "FILE_MISSING", "ไม่พบไฟล์ที่อัปโหลด กรุณาอัปโหลดใหม่")
    plan = _plan(storage.read(path))
    if is_demo([i.key for i in plan.items]):  # the demo workbook is for the dry-run only
        raise ApiError(422, "DEMO_FILE", "ไฟล์นี้มีข้อมูลตัวอย่าง (Serial ขึ้นต้นด้วย DEMO-) — ลบแถวตัวอย่างออกก่อนนำเข้าจริง")
    saved = backup(db, user)  # before anything is written
    chosen = set(include)
    existing = _existing(db, [i.key for i in plan.items])
    types = set(db.scalars(select(AssetType.code)))
    codes = {c for c in db.scalars(select(Asset.asset_code)) if c}
    result: dict[str, Any] = {"created": 0, "skipped_existing": 0, "skipped_review": 0, "backup": saved}
    try:
        for item in plan.items:
            if item.key in existing:
                result["skipped_existing"] += 1
            elif item.review and item.key not in chosen:
                result["skipped_review"] += 1
            else:
                _create_asset(db, item, job.sha256, user, types, codes)
                result["created"] += 1
        job.status, job.result = "committed", result
        job.committed_by, job.committed_at = user.id, datetime.now(UTC)
        db.commit()  # all or nothing
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "ALREADY_IMPORTED", "ไฟล์นี้นำเข้าไปแล้ว") from None
    except Exception:
        db.rollback()
        raise ApiError(500, "IMPORT_FAILED", "นำเข้าไม่สำเร็จ — ไม่มีข้อมูลใดถูกบันทึก") from None
    db.refresh(job)
    return job


def report_xlsx(job: ImportJob) -> bytes:
    """The dry-run report as a workbook people can sort and filter (Thai text, opens in Excel)."""
    r = job.report
    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet("สรุป")
    ws.append(["ชีต", "แถว", "จะสร้าง", "รวมซ้ำ", "ข้าม-นอกสำนักงานใหญ่", "ข้าม", "ต้องตรวจ", "ผิดพลาด"])
    for s in r["summary"]:
        ws.append(
            [
                s["sheet"],
                s["rows"],
                s["create"],
                s["merged"],
                s["skipped_offsite"],
                s["skipped"],
                s["review"],
                s["errors"],
            ]
        )
    ws = wb.create_sheet("ต้องตรวจ")
    ws.append(["Serial / key", "ชื่อ", "ประเภท", "เหตุผล", "ชีต", "แถว"])
    for i in r["items"]:
        if i["action"] == "review":
            src = i["source"][0]
            ws.append(
                [i["key"], i["name"], i["type_code"], " · ".join(i["review"]), src["sheet"], src["row"]]
            )
    ws = wb.create_sheet("ค่าขัดกัน")
    ws.append(["Serial", "ช่อง", "ค่าที่ใช้", "ค่าอื่น", "จากชีต", "ชีตที่ขัด"])
    for c in r["conflicts"]:
        ws.append([c["key"], c["field"], c["kept"], c["other"], c["kept_from"], c["other_from"]])
    ws = wb.create_sheet("ปัญหา")
    ws.append(["ชีต", "แถว", "ช่อง", "ค่า", "เหตุผล", "ระดับ"])
    for x in r["issues"]:
        ws.append([x["sheet"], x["row"], x["field"], x["value"], x["reason"], x["level"]])
    ws = wb.create_sheet("มีในระบบแล้ว")
    ws.append(["Serial", "ช่อง", "ในระบบ", "ในไฟล์"])
    for i in r["items"]:
        for d in i["diffs"]:
            ws.append([i["key"], d["field"], d["system"], d["file"]])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
