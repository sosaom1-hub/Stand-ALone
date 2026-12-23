"""The database check: one line per question, each ok / warn / fail.

Read-only. Constraints that were added NOT VALID are validated inside a transaction that is rolled
back, so the check never changes the catalog.
"""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, text
from sqlalchemy.exc import DBAPIError

from app.dbops import backups

ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"
FRESH = timedelta(hours=26)
RANK = {"ok": 0, "warn": 1, "fail": 2}

ORPHANS = {
    "อุปกรณ์ที่ลบแล้วแต่ยังมีตำแหน่ง": (
        "SELECT count(*) FROM asset_placements p JOIN assets a ON a.id = p.asset_id "
        "WHERE a.deleted_at IS NOT NULL AND p.mode <> 'unplaced'"
    ),
    "อยู่ในตู้ที่ลบแล้ว": (
        "SELECT count(*) FROM asset_placements p JOIN assets c ON c.id = p.container_id "
        "WHERE c.deleted_at IS NOT NULL"
    ),
    "การตรวจที่เปิดอยู่ของอุปกรณ์ที่ลบแล้ว": (
        "SELECT count(*) FROM monitor_checks m JOIN assets a ON a.id = m.asset_id "
        "WHERE a.deleted_at IS NOT NULL AND m.enabled"
    ),
    "แจ้งเตือนค้างของอุปกรณ์ที่ลบแล้ว": (
        "SELECT count(*) FROM alerts x JOIN assets a ON a.id = x.asset_id "
        "WHERE a.deleted_at IS NOT NULL AND x.state <> 'resolved'"
    ),
}


def _item(key: str, label: str, status: str, detail: str) -> dict[str, str]:
    return {"key": key, "label": label, "status": status, "detail": detail}


def _alembic(c: Connection) -> dict[str, str]:
    head = ScriptDirectory.from_config(Config(str(ALEMBIC_INI))).get_current_head()
    have = c.scalar(text("SELECT version_num FROM alembic_version"))
    ok = have == head
    return _item(
        "alembic",
        "โครงสร้างฐานข้อมูลเป็นรุ่นล่าสุด",
        "ok" if ok else "fail",
        f"{have}" if ok else f"ฐานข้อมูลอยู่ที่ {have} · โปรแกรมต้องการ {head} — รัน alembic upgrade head",
    )


def _constraints(c: Connection) -> dict[str, str]:
    total = (
        c.scalar(text("SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace")) or 0
    )
    pending = c.execute(
        text(
            "SELECT conrelid::regclass::text, conname FROM pg_constraint "
            "WHERE connamespace = 'public'::regnamespace AND NOT convalidated"
        )
    ).all()
    broken: list[str] = []
    for table, name in pending:
        sp = c.begin_nested()
        try:
            c.execute(text(f'ALTER TABLE {table} VALIDATE CONSTRAINT "{name}"'))  # names from the catalog
        except DBAPIError:
            broken.append(f"{table}.{name}")
        sp.rollback()
    if broken:
        return _item("constraints", "ข้อมูลผ่านกฎของฐานข้อมูลทุกข้อ", "fail", "ไม่ผ่าน: " + ", ".join(broken))
    return _item("constraints", "ข้อมูลผ่านกฎของฐานข้อมูลทุกข้อ", "ok", f"ตรวจ {total or 0} ข้อ")


def _orphans(c: Connection) -> dict[str, str]:
    found = {label: int(c.scalar(text(sql)) or 0) for label, sql in ORPHANS.items()}
    bad = {k: v for k, v in found.items() if v}
    if not bad:
        return _item("orphans", "ไม่มีข้อมูลค้างที่ไม่มีเจ้าของ", "ok", "ไม่พบ")
    return _item("orphans", "ไม่มีข้อมูลค้างที่ไม่มีเจ้าของ", "warn", " · ".join(f"{k} {v}" for k, v in bad.items()))


def _rows(c: Connection) -> dict[str, str]:
    counts = backups.table_counts(c)
    detail = " · ".join(f"{t} {n:,}" for t, n in counts.items() if t != "alembic_version")
    return _item("rows", "จำนวนแถวต่อตาราง", "ok", detail)


def _size(c: Connection) -> dict[str, str]:
    size = c.scalar(text("SELECT pg_size_pretty(pg_database_size(current_database()))"))
    return _item("size", "ขนาดฐานข้อมูล", "ok", str(size))


def _backup(now: datetime) -> dict[str, str]:
    label = "มี backup ภายใน 26 ชั่วโมง"
    latest = next(iter(backups.listing()), None)
    if latest is None:
        return _item("backup", label, "fail", 'ยังไม่มี backup — กด "Backup ตอนนี้"')
    hours = (now - latest.at).total_seconds() / 3600
    status = "ok" if now - latest.at < FRESH else "warn"
    return _item("backup", label, status, f"ล่าสุด {latest.id} · {hours:.0f} ชั่วโมงก่อน")


def run(c: Connection, now: datetime | None = None) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    with c.begin():
        items = [_alembic(c), _constraints(c), _orphans(c), _rows(c), _size(c), _backup(now)]
        c.rollback()  # whatever VALIDATE did stays undone
    worst = max(items, key=lambda i: RANK[i["status"]])["status"]
    return {"status": worst, "checked_at": now, "items": items}
