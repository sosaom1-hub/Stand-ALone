"""Monitoring checks attached to assets, and their results."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit
from app.errors import ApiError
from app.models import Asset, AssetType, CheckResult, MonitorCheck, User
from app.monitor.probes import ProbeResult
from app.monitor.runner import CheckSpec
from app.schemas.check import CheckCreate, CheckOut, CheckUpdate
from app.services import status as status_svc
from app.services.common import check_version, not_found, version_conflict

MAX_RESULTS = 5000


def _invalid(code: str, msg: str) -> ApiError:
    return ApiError(422, code, msg)


def _asset(db: Session, asset_id: uuid.UUID, live: bool) -> Asset:
    a = db.get(Asset, asset_id)
    if a is None or (live and a.deleted_at is not None):
        raise not_found("อุปกรณ์")
    return a


def _check(db: Session, check_id: uuid.UUID) -> MonitorCheck:
    c = db.get(MonitorCheck, check_id)
    if c is None:
        raise not_found("การตรวจ")
    return c


def _shape(kind: str, port: int | None, path: str | None) -> tuple[int | None, str | None]:
    """Fill defaults per kind and reject fields that don't belong to it."""
    if kind == "icmp":
        if port is not None or path is not None:
            raise _invalid("INVALID_FIELDS", "การ ping ไม่ใช้พอร์ตหรือ path")
        return None, None
    if kind == "tcp":
        if port is None:
            raise _invalid("PORT_REQUIRED", "การตรวจแบบ TCP ต้องระบุพอร์ต")
        if path is not None:
            raise _invalid("INVALID_FIELDS", "การตรวจแบบ TCP ไม่ใช้ path")
        return port, None
    return port or 80, path or "/"


def _default_kind(t: AssetType | None) -> tuple[str, int | None]:
    """asset_types.default_check is 'icmp' or '<kind>:<port>' (e.g. 'tcp:443')."""
    raw = (t.default_check if t else None) or ""
    kind, _, port = raw.partition(":")
    if kind not in ("icmp", "tcp", "http"):
        raise _invalid("KIND_REQUIRED", "ประเภทอุปกรณ์นี้ไม่มีการตรวจเริ่มต้น กรุณาเลือกวิธีตรวจ")
    return kind, int(port) if port.isdigit() else None


def _one_ping(db: Session, kind: str, target: str, enabled: bool, own: uuid.UUID | None = None) -> None:
    """At most one enabled ping per target: a second would ping the device more often than every 30 s."""
    if kind != "icmp" or not enabled:
        return
    q = select(MonitorCheck.id).where(
        MonitorCheck.kind == "icmp",
        MonitorCheck.enabled.is_(True),
        func.lower(MonitorCheck.target) == target.lower(),
    )
    if own is not None:
        q = q.where(MonitorCheck.id != own)
    # shortcut: two requests at the same instant can both pass; a partial unique index needs a migration
    if db.scalar(q.limit(1)) is not None:
        raise ApiError(409, "PING_TAKEN", f"มีการ ping {target} อยู่แล้ว — ปิดหรือแก้การตรวจเดิมก่อน")


def list_for_asset(db: Session, asset_id: uuid.UUID) -> list[MonitorCheck]:
    _asset(db, asset_id, live=False)
    return list(
        db.scalars(
            select(MonitorCheck).where(MonitorCheck.asset_id == asset_id).order_by(MonitorCheck.created_at)
        )
    )


def create(db: Session, asset_id: uuid.UUID, body: CheckCreate, user: User) -> MonitorCheck:
    a = _asset(db, asset_id, live=True)
    port = body.port
    kind: str
    if body.kind:
        kind = body.kind
    else:
        kind, default_port = _default_kind(db.get(AssetType, a.type_code))
        port = port or default_port
    target = body.target or (str(a.ip_address) if a.ip_address else None)
    if not target:
        raise _invalid("TARGET_REQUIRED", "อุปกรณ์นี้ยังไม่มี IP address — กรุณาระบุ IP หรือชื่อเครื่องที่จะตรวจ")
    port, path = _shape(kind, port, body.path)
    _one_ping(db, kind, target, body.enabled)
    data: dict[str, Any] = {**body.model_dump(), "kind": kind, "target": target, "port": port, "path": path}
    c = MonitorCheck(id=uuid.uuid4(), asset_id=a.id, **data)
    db.add(c)
    audit(db, "created", "monitor_checks", row_id=c.id, user_id=user.id, diff={"asset_id": str(a.id), **data})
    db.commit()
    db.refresh(c)
    status_svc.recompute(db, c.asset_id)
    return c


def _not_zabbix(c: MonitorCheck) -> MonitorCheck:
    if c.kind == "zabbix":
        raise ApiError(
            409, "FROM_ZABBIX", "การตรวจนี้รับผลจาก Zabbix ทุก 60 วินาที — ยกเลิกคู่ได้ที่หน้าการเชื่อมต่อ → จับคู่ host"
        )
    return c


def update(db: Session, check_id: uuid.UUID, body: CheckUpdate, user: User) -> MonitorCheck:
    c = _not_zabbix(_check(db, check_id))
    check_version(c, body.version, CheckOut)
    changes = body.model_dump(exclude_unset=True, exclude={"version"}, exclude_none=True)
    kind = changes.get("kind", c.kind)
    # switching kind resets fields that belong to the old kind unless new ones are given
    port = changes.get("port", None if "kind" in changes and kind != c.kind else c.port)
    path = changes.get("path", None if "kind" in changes and kind != c.kind else c.path)
    changes["port"], changes["path"] = _shape(kind, port, path)
    _one_ping(db, kind, changes.get("target", c.target), changes.get("enabled", c.enabled), c.id)
    for k, v in changes.items():
        setattr(c, k, v)
    audit(db, "updated", "monitor_checks", row_id=c.id, user_id=user.id, diff=changes)
    try:
        db.commit()
    except StaleDataError:
        db.rollback()
        db.refresh(c)
        raise version_conflict(c, CheckOut) from None
    db.refresh(c)
    status_svc.recompute(db, c.asset_id)  # enabling/disabling or new thresholds change the status now
    return c


def delete(db: Session, check_id: uuid.UUID, version: int, user: User) -> None:
    c = _not_zabbix(_check(db, check_id))
    check_version(c, version, CheckOut)
    audit(
        db,
        "deleted",
        "monitor_checks",
        row_id=c.id,
        user_id=user.id,
        diff={"asset_id": str(c.asset_id), "kind": c.kind, "target": c.target, "port": c.port},
    )
    asset_id = c.asset_id
    db.delete(c)  # results go with it (ON DELETE CASCADE)
    db.commit()
    status_svc.recompute(db, asset_id)


def results(db: Session, check_id: uuid.UUID, hours: int) -> list[CheckResult]:
    _check(db, check_id)
    since = datetime.now(UTC) - timedelta(hours=hours)
    q = (
        select(CheckResult)
        .where(CheckResult.check_id == check_id, CheckResult.at >= since)
        .order_by(CheckResult.at.desc())
        .limit(MAX_RESULTS)
    )
    return list(db.scalars(q))


def spec(db: Session, check_id: uuid.UUID) -> CheckSpec:
    c = _not_zabbix(_check(db, check_id))
    return CheckSpec(kind=c.kind, target=c.target, port=c.port, path=c.path, timeout_ms=c.timeout_ms)


def record(db: Session, check_id: uuid.UUID, r: ProbeResult) -> CheckResult:
    row = CheckResult(
        check_id=check_id, at=datetime.now(UTC), ok=r.ok, latency_ms=r.latency_ms, detail=r.detail[:500]
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    c = db.get(MonitorCheck, check_id)
    if c is not None:
        status_svc.recompute(db, c.asset_id)
    return row
