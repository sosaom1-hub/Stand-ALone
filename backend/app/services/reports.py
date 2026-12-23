"""Reports: seven kinds, written as .xlsx, .pdf (header block, frozen header, real dates, Thai font)
or .csv (UTF-8 with BOM). Every export is audited; more than MAX_ROWS rows asks the user to filter.

PDF is rendered by services/pdf.py (WeasyPrint).
"""

import csv
import io
import json
import re
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from openpyxl import Workbook  # type: ignore[import-untyped]
from openpyxl.styles import Alignment, Font, PatternFill  # type: ignore[import-untyped]
from openpyxl.utils import get_column_letter  # type: ignore[import-untyped]
from sqlalchemy import func, select, true
from sqlalchemy.orm import Session, aliased

from app.audit import audit
from app.auth import site_scope
from app.auth.permissions import has_perm
from app.config import get_settings
from app.errors import ApiError
from app.models import (
    Alert,
    Asset,
    AssetComment,
    AssetEvent,
    AssetPlacement,
    AssetType,
    AuditLog,
    Floor,
    Room,
    User,
)
from app.models.revision import Revision
from app.schemas.asset import AssetRow
from app.services import assets as assets_svc
from app.services import dashboard, pdf

TZ = ZoneInfo(get_settings().timezone)  # local time of the company (TIMEZONE in .env)
MAX_ROWS = 5000
FONT = "Sarabun"  # Thai; Excel falls back to a Thai-capable font when it is missing

KINDS = {
    "assets": "ทะเบียนทรัพย์สิน",
    "by_location": "สรุปตามชั้นและห้อง",
    "by_status": "สรุปตามประเภทและสถานะ",
    "warranty": "ประกันใกล้หมด",
    "not_asset": "อุปกรณ์ที่ไม่เป็นทรัพย์สิน",
    "changes": "ประวัติการเปลี่ยนแปลง",
    "alerts": "แจ้งเตือน",
    "full": "ฐานข้อมูลทั้งหมด",
}
FULL_MAX_ROWS = 200_000  # per sheet; Excel holds ~1M, this keeps the file openable
EVENT_TH = {
    "created": "เพิ่มอุปกรณ์",
    "updated": "แก้ไขข้อมูล",
    "moved": "ย้ายตำแหน่ง",
    "deleted": "ลบ",
    "restored": "กู้คืน",
    "lifecycle_changed": "เปลี่ยนสถานะการใช้งาน",
    "imported": "นำเข้าข้อมูล",
    "asset_flag_changed": "เปลี่ยนสถานะทรัพย์สิน",
    "reverted": "ย้อนรายการจากประวัติ",
}
LIFECYCLE_TH = {
    "in_use": "ใช้งาน",
    "spare": "สำรอง",
    "in_repair": "ส่งซ่อม",
    "retired": "เลิกใช้",
    "disposed": "จำหน่ายแล้ว",
}
STATUS_TH = {
    "ok": "ปกติ",
    "warn": "ช้า/เตือน",
    "down": "ล่ม",
    "nodata": "ไม่มีข้อมูล",
    "maintenance": "ปิดปรับปรุง",
    "unmonitored": "ไม่ได้ตั้ง monitor",
}
FILTER_TH = {
    "q": "ค้นหา",
    "type_code": "ประเภท",
    "floor_ids": "ชั้น",
    "room_id": "ห้อง",
    "status": "สถานะ",
    "is_asset": "สถานะทรัพย์สิน",
    "lifecycle": "การใช้งาน",
    "department_id": "หน่วยงาน",
    "warranty_before": "ประกันหมดก่อน",
    "warranty_after": "ประกันหมดตั้งแต่",
}

# the asset register's columns, keyed like the table's columns (the table sends the ones it shows)
ASSET_COLS: dict[str, str] = {
    "status": "สถานะ",
    "asset_code": "รหัส",
    "name": "ชื่อ",
    "type": "ประเภท",
    "vendor": "ยี่ห้อ",
    "model": "รุ่น",
    "serial_no": "SN",
    "ip_address": "IP",
    "location": "ชั้น / ห้อง",
    "is_asset": "สถานะทรัพย์สิน",
    "lifecycle": "การใช้งาน",
    "department": "หน่วยงาน",
    "custodian": "ผู้ดูแล",
    "warranty_end": "ประกันถึง",
    "service_tag": "Service Tag",
    "hostname": "ชื่อเครื่อง",
    "mac_address": "MAC",
    "os_firmware": "OS / Firmware",
    "purchase_date": "วันที่ซื้อ",
    "purchase_price": "ราคา",
    "invoice_no": "อ้างอิงใบกำกับภาษี",
    "invoice_date": "วันที่ใบกำกับภาษี",
    "notes": "หมายเหตุ",
    "created": "เพิ่มเมื่อ",
    "comments": "คอมเมนต์",
    "updated": "แก้ล่าสุด",
}


@dataclass
class Report:
    kind: str
    title: str
    head: list[str]
    rows: list[list[Any]]
    filters: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Params:
    table: assets_svc.TableQuery = assets_svc.TableQuery()
    cols: tuple[str, ...] | None = None
    days: int = 90
    date_from: date | None = None
    date_to: date | None = None


def _local(dt: datetime | None) -> datetime | None:
    """Excel has no time zones: Bangkok wall-clock time, naive."""
    return dt.astimezone(TZ).replace(tzinfo=None) if dt else None


def _too_many(n: int) -> None:
    if n > MAX_ROWS:
        raise ApiError(
            422, "TOO_MANY_ROWS", f"รายงานนี้มี {n:,} แถว เกิน {MAX_ROWS:,} แถว — กรุณากรองเพิ่ม", {"rows": n}
        )


def _filters_text(db: Session, tq: assets_svc.TableQuery) -> list[str]:
    out: list[str] = []
    for k, label in FILTER_TH.items():
        v = getattr(tq, k)
        if v in (None, ""):
            continue
        if k == "type_code":  # "a,b": every type's name
            names = dict(db.execute(select(AssetType.code, AssetType.name_th)).tuples().all())
            v = ", ".join(names.get(c, c) for c in str(v).split(",") if c)
        elif k == "floor_ids":
            floors = dict(db.execute(select(Floor.id, Floor.name).where(Floor.id.in_(v))).tuples().all())
            v = ", ".join(floors.get(f, str(f)) for f in v)
        elif k == "room_id":
            v = db.scalar(select(Room.name).where(Room.id == v)) or v
        elif k == "status":
            v = ", ".join(STATUS_TH.get(s, s) for s in str(v).split(","))
        elif k == "is_asset":
            v = "เป็นทรัพย์สิน" if v else "ไม่เป็นทรัพย์สิน"
        elif k == "lifecycle":
            v = LIFECYCLE_TH.get(str(v), v)
        out.append(f"{label}: {v}")
    if tq.ids is not None:
        out.append(f"เฉพาะที่เลือก {len(tq.ids)} รายการ")
    return out


def _asset_rows(db: Session, tq: assets_svc.TableQuery) -> tuple[list[AssetRow], int]:
    rows, total = assets_svc.table(db, tq)
    _too_many(total)
    return rows, total


def _asset_value(r: Any, key: str, types: dict[str, str]) -> Any:
    loc = " · ".join(x for x in (r.floor_name, r.room_name) if x) or (
        f"รอจัดวาง · ชั้น {r.start_floor}" if r.start_floor is not None else ""
    )
    return {
        "status": STATUS_TH.get(r.status or "unmonitored", ""),
        "asset_code": r.asset_code,
        "name": r.name,
        "type": types.get(r.type_code, r.type_code),
        "vendor": r.vendor,
        "model": r.model,
        "serial_no": r.serial_no,
        "ip_address": r.ip_address,
        "location": loc,
        "is_asset": "เป็นทรัพย์สิน" if r.is_asset else "ไม่เป็นทรัพย์สิน",
        "lifecycle": LIFECYCLE_TH.get(r.lifecycle, r.lifecycle),
        "department": r.department_name,
        "custodian": r.custodian,
        "warranty_end": r.warranty_end,
        "service_tag": r.service_tag,
        "hostname": r.hostname,
        "mac_address": r.mac_address,
        "os_firmware": r.os_firmware,
        "purchase_date": r.purchase_date,
        "purchase_price": r.purchase_price,
        "invoice_no": r.invoice_no,
        "invoice_date": r.invoice_date,
        "notes": r.notes,
        "created": _local(r.created_at),
        "comments": r.comment_count,
        "updated": _local(r.updated_at),
    }[key]


def _types(db: Session) -> dict[str, str]:
    return {c: n for c, n in db.execute(select(AssetType.code, AssetType.name_th))}


def build(
    db: Session, kind: str, p: Params, sites: frozenset[uuid.UUID] | None = None
) -> Report:  # sites = the user's sites, None = every site
    ours = true() if sites is None else Asset.site_id.in_(sites)
    if kind not in KINDS:
        raise ApiError(404, "NOT_FOUND", "ไม่มีรายงานนี้")
    title = KINDS[kind]
    types = _types(db)
    today = datetime.now(UTC).astimezone(TZ).date()

    if kind == "assets":
        cols = [c for c in (p.cols or tuple(ASSET_COLS)) if c in ASSET_COLS] or list(ASSET_COLS)
        tq = assets_svc.TableQuery(**{**p.table.__dict__, "page": 1, "page_size": MAX_ROWS + 1})
        rows, _ = _asset_rows(db, tq)
        return Report(
            kind,
            title,
            [ASSET_COLS[c] for c in cols],
            [[_asset_value(r, c, types) for c in cols] for r in rows],
            _filters_text(db, p.table),
        )

    if kind == "by_status":
        s = dashboard.summary(db, sites=sites)
        keys = ["ok", "warn", "maintenance", "down", "nodata", "unmonitored"]
        return Report(
            kind,
            title,
            ["ประเภท", *(STATUS_TH[k] for k in keys), "รวม"],
            [[r["name"], *(r[k] for k in keys), r["total"]] for r in s["by_type"]],
        )

    if kind == "by_location":
        pl, cp, sf = aliased(AssetPlacement), aliased(AssetPlacement), aliased(Floor)
        floor_id = func.coalesce(pl.floor_id, cp.floor_id)
        room_id = func.coalesce(pl.room_id, cp.room_id)
        f, rm = aliased(Floor), aliased(Room)
        q = (
            select(
                func.coalesce(f.name, sf.name),
                func.coalesce(f.level, sf.level),
                rm.name,
                Asset.type_code,
                func.count(),
            )
            .select_from(Asset)
            .outerjoin(pl, pl.asset_id == Asset.id)
            .outerjoin(cp, cp.asset_id == pl.container_id)
            .outerjoin(f, f.id == floor_id)
            .outerjoin(rm, rm.id == room_id)
            .outerjoin(sf, (floor_id.is_(None)) & (sf.level == Asset.extra["start_floor"].as_integer()))
            .where(Asset.deleted_at.is_(None), ours)
            .group_by(
                func.coalesce(f.name, sf.name), func.coalesce(f.level, sf.level), rm.name, Asset.type_code
            )
            .order_by(func.coalesce(f.level, sf.level).nulls_last(), rm.name.nulls_last(), Asset.type_code)
        )
        out = [
            [fl or "(ยังไม่ระบุชั้น)", room or "(ไม่ระบุห้อง)", types.get(t, t), n]
            for fl, _, room, t, n in db.execute(q)
        ]
        return Report(kind, title, ["ชั้น", "ห้อง", "ประเภท", "จำนวน"], out)

    if kind == "warranty":
        if p.days not in (30, 60, 90):
            raise ApiError(422, "BAD_DAYS", "เลือกได้ 30, 60 หรือ 90 วัน")
        tq = assets_svc.TableQuery(
            warranty_after=today,
            warranty_before=today + timedelta(days=p.days + 1),
            sort="warranty_end",
            page_size=MAX_ROWS + 1,
            sites=sites,
        )
        rows, _ = _asset_rows(db, tq)
        return Report(
            kind,
            f"{title} ({p.days} วัน)",
            ["ชื่อ", "รหัส", "ประเภท", "ชั้น / ห้อง", "ประกันถึง", "เหลือ (วัน)"],
            [
                [
                    r.name,
                    r.asset_code,
                    types.get(r.type_code, r.type_code),
                    _asset_value(r, "location", types),
                    r.warranty_end,
                    (r.warranty_end - today).days if r.warranty_end else None,
                ]
                for r in rows
            ],
            [f"หมดภายใน {p.days} วัน นับจาก {today:%d/%m/}{today.year + 543}"],
        )

    if kind == "not_asset":
        tq = assets_svc.TableQuery(is_asset=False, sort="type_code", page_size=MAX_ROWS + 1, sites=sites)
        rows, _ = _asset_rows(db, tq)
        return Report(
            kind,
            title,
            ["ชื่อ", "ประเภท", "ชั้น / ห้อง", "การใช้งาน", "หมายเหตุ"],
            [
                [
                    r.name,
                    types.get(r.type_code, r.type_code),
                    _asset_value(r, "location", types),
                    LIFECYCLE_TH.get(r.lifecycle, r.lifecycle),
                    r.notes,
                ]
                for r in rows
            ],
        )

    # dated reports: [from 00:00, to + 1 day 00:00) Bangkok time; default the last 7 days
    d_to = p.date_to or today
    d_from = p.date_from or (d_to - timedelta(days=6))
    if d_from > d_to:
        raise ApiError(422, "BAD_RANGE", "วันเริ่มต้องไม่หลังวันสิ้นสุด")
    start = datetime.combine(d_from, time.min, TZ)
    end = datetime.combine(d_to + timedelta(days=1), time.min, TZ)
    period = f"ช่วง {d_from:%d/%m/}{d_from.year + 543} – {d_to:%d/%m/}{d_to.year + 543}"

    if kind == "changes":
        n = (
            db.scalar(
                select(func.count())
                .select_from(AssetEvent)
                .join(Asset, Asset.id == AssetEvent.asset_id)
                .where(AssetEvent.at >= start, AssetEvent.at < end, ours)
            )
            or 0
        )
        _too_many(n)
        q_ev = (
            select(AssetEvent, Asset.name, User.display_name)
            .join(Asset, Asset.id == AssetEvent.asset_id)
            .outerjoin(User, User.id == AssetEvent.user_id)
            .where(AssetEvent.at >= start, AssetEvent.at < end, ours)
            .order_by(AssetEvent.at.desc())
        )
        return Report(
            kind,
            title,
            ["เวลา", "ผู้ทำ", "อุปกรณ์", "เหตุการณ์", "ก่อน", "หลัง", "เหตุผล"],
            [
                [
                    _local(e.at),
                    who or "ระบบ",
                    name,
                    EVENT_TH.get(e.kind, e.kind),
                    _kv(e.before),
                    _kv(e.after),
                    e.reason,
                ]
                for e, name, who in db.execute(q_ev)
            ],
            [period],
        )

    # alerts
    n = (
        db.scalar(
            select(func.count())
            .select_from(Alert)
            .join(Asset, Asset.id == Alert.asset_id)
            .where(Alert.opened_at >= start, Alert.opened_at < end, ours)
        )
        or 0
    )
    _too_many(n)
    acked, resolved = aliased(User), aliased(User)
    q_al = (
        select(Alert, Asset.name, acked.display_name, resolved.display_name)
        .join(Asset, Asset.id == Alert.asset_id)
        .outerjoin(acked, acked.id == Alert.acked_by_id)
        .outerjoin(resolved, resolved.id == Alert.resolved_by_id)
        .where(Alert.opened_at >= start, Alert.opened_at < end, ours)
        .order_by(Alert.opened_at.desc())
    )
    state = {"open": "เปิดอยู่", "ack": "รับทราบแล้ว", "resolved": "ปิดแล้ว"}
    sev = {"down": "ล่ม", "warn": "ช้า", "info": "แจ้ง"}
    return Report(
        kind,
        title,
        ["เปิดเมื่อ", "อุปกรณ์", "ระดับ", "หัวข้อ", "รายละเอียด", "สถานะ", "รับทราบโดย", "ปิดเมื่อ", "ปิดโดย"],
        [
            [
                _local(a.opened_at),
                name,
                sev.get(a.severity, a.severity),
                a.title,
                a.detail,
                state.get(a.state, a.state),
                ack_by,
                _local(a.resolved_at),
                (res_by or "ระบบ (อัตโนมัติ)") if a.state == "resolved" else None,
            ]
            for a, name, ack_by, res_by in db.execute(q_al)
        ],
        [period],
    )


def _kv(d: dict[str, Any] | None) -> str:
    if not d:
        return ""
    return ", ".join(
        f"{k}: {json.dumps(v, ensure_ascii=False) if isinstance(v, dict | list) else v}" for k, v in d.items()
    )


# ---- writers -------------------------------------------------------------------------------------------


def _safe(v: Any) -> Any:
    """A cell a spreadsheet would run as a formula is made plain text."""
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + v
    return v


def to_csv(rep: Report) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["#", *rep.head])
    for i, r in enumerate(rep.rows, 1):
        w.writerow([i, *(_csv_cell(v) for v in r)])
    return ("﻿" + buf.getvalue()).encode("utf-8")


def _csv_cell(v: Any) -> Any:
    if isinstance(v, datetime):
        return v.strftime("%Y-%m-%d %H:%M")
    if isinstance(v, date):
        return v.isoformat()
    return "" if v is None else _safe(v)


def to_xlsx(rep: Report, user: User, at: datetime) -> bytes:
    wb = Workbook()
    _write_sheet(wb.active, rep, user, at)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _write_sheet(ws: Any, rep: Report, user: User, at: datetime, sheet_title: str | None = None) -> None:
    """One report on one worksheet: header block, frozen bold header, real dates, sensible widths."""
    # Excel refuses \ / * ? : [ ] in a sheet name
    ws.title = re.sub(r"[\\/*?:\[\]]", "-", sheet_title or rep.title)[:31]
    thai, bold = Font(name=FONT, size=11), Font(name=FONT, size=11, bold=True)
    when = at.astimezone(TZ)
    meta: Sequence[tuple[str, Font]] = (
        (rep.title, Font(name=FONT, size=16, bold=True)),
        (get_settings().company_name, Font(name=FONT, size=11, color="0A5598")),
        ("ตัวกรอง: " + (" · ".join(rep.filters) if rep.filters else "ทั้งหมด"), thai),
        (
            f"ผู้ออก: {user.display_name} · วันเวลา: {when:%d/%m/}{when.year + 543} {when:%H:%M}"
            f" · {len(rep.rows):,} แถว",
            thai,
        ),
    )
    for i, (text, font) in enumerate(meta, 1):
        c = ws.cell(row=i, column=1, value=text)
        c.font = font
    top = len(meta) + 2
    fill = PatternFill("solid", fgColor="E8EEF5")
    for j, label in enumerate(["#", *rep.head], 1):
        c = ws.cell(row=top, column=j, value=label)
        c.font, c.fill, c.alignment = bold, fill, Alignment(vertical="center")
    widths = [4, *(max(8, len(h) + 2) for h in rep.head)]
    for i, r in enumerate(rep.rows, 1):
        ws.cell(row=top + i, column=1, value=i).font = thai
        for j, v in enumerate(r, 2):
            c = ws.cell(row=top + i, column=j, value=_safe(v))
            c.font = thai
            if isinstance(v, datetime):
                c.number_format = "dd/mm/yyyy hh:mm"
                widths[j - 1] = max(widths[j - 1], 17)
            elif isinstance(v, date):
                c.number_format = "dd/mm/yyyy"
                widths[j - 1] = max(widths[j - 1], 12)
            elif isinstance(v, str):
                widths[j - 1] = min(60, max(widths[j - 1], len(v) + 2))
    for j, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = f"A{top + 1}"
    ws.auto_filter.ref = f"A{top}:{get_column_letter(len(widths))}{top + max(1, len(rep.rows))}"


# ---- the whole database (Admin) ---------------------------------------------------------------------


def _who(db: Session) -> dict[Any, str]:
    return {i: n for i, n in db.execute(select(User.id, User.display_name))}


def _cap(n: int, what: str) -> None:
    if n > FULL_MAX_ROWS:
        raise ApiError(
            422, "TOO_MANY_ROWS", f"{what} มี {n:,} แถว เกิน {FULL_MAX_ROWS:,} แถวต่อแผ่นงาน", {"rows": n}
        )


def _full_assets(db: Session, types: dict[str, str], who: dict[Any, str]) -> Report:
    """Every asset (deleted ones too) with every column; each key typed into `extra` gets its own column."""
    tq = assets_svc.TableQuery(include_deleted=True, sort="name", page_size=FULL_MAX_ROWS + 1)
    rows, total = assets_svc.table(db, tq)
    _cap(total, "อุปกรณ์")
    extra = {i: e or {} for i, e in db.execute(select(Asset.id, Asset.extra))}
    deleted_by = {i: d for i, d in db.execute(select(Asset.id, Asset.deleted_by_id))}
    keys = sorted({k for e in extra.values() for k in e})
    cols = list(ASSET_COLS)
    head = ["รหัสระบบ", *(ASSET_COLS[c] for c in cols), "ลบเมื่อ", "ลบโดย", "เหตุผลที่ลบ", *keys]
    out = []
    for r in rows:
        e = extra.get(r.id, {})
        out.append(
            [
                str(r.id),
                *(_asset_value(r, c, types) for c in cols),
                _local(r.deleted_at),
                who.get(deleted_by.get(r.id)),
                r.delete_reason,
                *(_plain(e.get(k)) for k in keys),
            ]
        )
    return Report("full", "อุปกรณ์", head, out)


def _plain(v: Any) -> Any:
    return json.dumps(v, ensure_ascii=False) if isinstance(v, dict | list) else v


def _full_logs(db: Session, who: dict[Any, str]) -> list[Report]:
    names = {i: n for i, n in db.execute(select(Asset.id, Asset.name))}
    for model, what in ((AssetEvent, "ประวัติอุปกรณ์"), (Revision, "ประวัติทุกรายการ"), (AuditLog, "บันทึกระบบ")):
        _cap(db.scalar(select(func.count()).select_from(model)) or 0, what)
    events = db.scalars(select(AssetEvent).order_by(AssetEvent.at.desc())).all()
    revs = db.scalars(select(Revision).order_by(Revision.at.desc(), Revision.id.desc())).all()
    logs = db.scalars(select(AuditLog).order_by(AuditLog.at.desc(), AuditLog.id.desc())).all()
    comments = db.scalars(select(AssetComment).order_by(AssetComment.created_at.desc())).all()
    alerts = db.scalars(select(Alert).order_by(Alert.opened_at.desc())).all()
    state = {"open": "เปิดอยู่", "ack": "รับทราบแล้ว", "resolved": "ปิดแล้ว"}
    return [
        Report(
            "full",
            "ประวัติอุปกรณ์",
            ["เวลา", "ผู้ทำ", "อุปกรณ์", "เหตุการณ์", "ก่อน", "หลัง", "เหตุผล", "รหัสอุปกรณ์"],
            [
                [
                    _local(e.at),
                    who.get(e.user_id, "ระบบ"),
                    names.get(e.asset_id),
                    EVENT_TH.get(e.kind, e.kind),
                    _kv(e.before),
                    _kv(e.after),
                    e.reason,
                    str(e.asset_id),
                ]
                for e in events
            ],
        ),
        Report(
            "full",
            "ประวัติทุกรายการ",
            ["เวลา", "ผู้ทำ", "ข้อมูล", "การกระทำ", "ก่อน", "หลัง", "รหัสรายการ", "เลขที่", "ย้อนรายการเลขที่"],
            [
                [
                    _local(v.at),
                    who.get(v.user_id, "ระบบ"),
                    v.entity,
                    v.action,
                    _kv(v.before),
                    _kv(v.after),
                    str(v.entity_id),
                    v.id,
                    v.reverts_id,
                ]
                for v in revs
            ],
        ),
        Report(
            "full",
            "บันทึกระบบ",
            ["เวลา", "ผู้ใช้", "ตาราง", "รายการ", "การกระทำ", "รายละเอียด", "IP", "เลขที่"],
            [
                [
                    _local(x.at),
                    who.get(x.user_id, "ระบบ"),
                    x.table_name,
                    x.row_id,
                    x.action,
                    _kv(x.diff),
                    str(x.ip) if x.ip else None,
                    x.id,
                ]
                for x in logs
            ],
        ),
        Report(
            "full",
            "คอมเมนต์",
            ["เวลา", "ผู้เขียน", "อุปกรณ์", "ข้อความ", "แก้ไขเมื่อ", "ลบเมื่อ"],
            [
                [
                    _local(c.created_at),
                    who.get(c.author_id),
                    names.get(c.asset_id),
                    c.body,
                    _local(c.edited_at),
                    _local(c.deleted_at),
                ]
                for c in comments
            ],
        ),
        Report(
            "full",
            "แจ้งเตือน",
            ["เปิดเมื่อ", "อุปกรณ์", "ระดับ", "หัวข้อ", "รายละเอียด", "สถานะ", "รับทราบโดย", "ปิดเมื่อ", "ปิดโดย"],
            [
                [
                    _local(a.opened_at),
                    names.get(a.asset_id),
                    a.severity,
                    a.title,
                    a.detail,
                    state.get(a.state, a.state),
                    who.get(a.acked_by_id),
                    _local(a.resolved_at),
                    who.get(a.resolved_by_id),
                ]
                for a in alerts
            ],
        ),
    ]


def full_xlsx(db: Session, user: User, at: datetime) -> tuple[bytes, int]:
    """One workbook: a summary sheet, then every asset and every log."""
    types, who = _types(db), _who(db)
    parts = [_full_assets(db, types, who), *_full_logs(db, who)]
    wb = Workbook()
    summary = Report("full", "ฐานข้อมูลทั้งหมด", ["แผ่นงาน", "จำนวนแถว"], [[p.title, len(p.rows)] for p in parts])
    _write_sheet(wb.active, summary, user, at, "สรุป")
    for p in parts:
        _write_sheet(wb.create_sheet(), p, user, at)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue(), sum(len(p.rows) for p in parts)


def export(db: Session, kind: str, fmt: str, p: Params, user: User) -> tuple[bytes, str, str]:
    """(bytes, media type, file name). Audited."""
    now = datetime.now(UTC)
    if kind == "full":
        if not has_perm(user.role, "db.admin"):
            raise ApiError(403, "FORBIDDEN", "ส่งออกฐานข้อมูลทั้งหมดได้เฉพาะ Admin")
        if fmt != "xlsx":
            raise ApiError(422, "XLSX_ONLY", "ฐานข้อมูลทั้งหมดส่งออกเป็น Excel เท่านั้น (หลายแผ่นงานในไฟล์เดียว)")
        data, n = full_xlsx(db, user, now)
        audit(db, "report_export", "reports", user_id=user.id, diff={"kind": kind, "format": fmt, "rows": n})
        db.commit()
        name = f"itops-full-{now.astimezone(TZ):%Y%m%d-%H%M}.xlsx"
        return data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name
    rep = build(db, kind, p, site_scope.sites_of(user))
    if fmt == "csv":
        data, media = to_csv(rep), "text/csv; charset=utf-8"
    elif fmt == "pdf":
        data, media = pdf.render(rep, user.display_name, now), "application/pdf"
    else:
        data, media = (
            to_xlsx(rep, user, now),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    audit(
        db,
        "report_export",
        "reports",
        user_id=user.id,
        diff={"kind": kind, "format": fmt, "rows": len(rep.rows), "filters": rep.filters},
    )
    db.commit()
    return data, media, f"itops-{kind}-{now.astimezone(TZ):%Y%m%d-%H%M}.{fmt}"


def parse_ids(raw: str | None) -> tuple[uuid.UUID, ...] | None:
    if not raw:
        return None
    try:
        ids = tuple(uuid.UUID(x) for x in raw.split(",") if x.strip())
    except ValueError:
        raise ApiError(422, "BAD_IDS", "รายการที่เลือกไม่ถูกต้อง") from None
    if len(ids) > MAX_ROWS:
        raise ApiError(422, "TOO_MANY_ROWS", f"เลือกได้ไม่เกิน {MAX_ROWS:,} รายการ")
    return ids
