"""Alerts and maintenance windows. Rules: app/monitor/alerting.py."""

import uuid
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from app.audit import audit
from app.config import get_settings
from app.errors import ApiError
from app.models import Alert, Asset, AssetPlacement, Floor, MaintenanceWindow, MonitorCheck, User
from app.monitor.alerting import plan
from app.services import notify

TZ = ZoneInfo(get_settings().timezone)  # local time of the company (TIMEZONE in .env)
TITLE = {"down": "{name} ไม่ตอบสนอง", "warn": "{name} ตอบช้า"}


def _key(kind: str, asset_id: uuid.UUID) -> str:
    return f"{kind}:{asset_id}"


def floor_of(db: Session, asset_id: uuid.UUID) -> uuid.UUID | None:
    """The floor an asset is on; a device in a rack is on the rack's floor."""
    p = aliased(AssetPlacement)
    cp = aliased(AssetPlacement)
    row = db.execute(
        select(func.coalesce(p.floor_id, cp.floor_id))
        .select_from(p)
        .outerjoin(cp, cp.asset_id == p.container_id)
        .where(p.asset_id == asset_id)
    ).scalar()
    return row


def active_window(db: Session, asset_id: uuid.UUID, now: datetime) -> MaintenanceWindow | None:
    floor = floor_of(db, asset_id)
    target = MaintenanceWindow.asset_id == asset_id
    if floor is not None:
        target = or_(target, MaintenanceWindow.floor_id == floor)
    return db.scalars(
        select(MaintenanceWindow)
        .where(
            target,
            MaintenanceWindow.cancelled_at.is_(None),
            MaintenanceWindow.starts_at <= now,
            MaintenanceWindow.ends_at > now,
        )
        .order_by(MaintenanceWindow.ends_at.desc())
        .limit(1)
    ).first()


def window_reason(w: MaintenanceWindow) -> str:
    return f"ปิดปรับปรุงตามแผน: {w.reason} (ถึง {w.ends_at.astimezone(TZ):%d/%m %H:%M})"


def sync(db: Session, asset_id: uuid.UUID, status: str, reason: str, now: datetime) -> None:
    """Open / close this asset's alerts for its new status. The caller commits."""
    open_rows = list(
        db.scalars(
            select(Alert).where(
                Alert.asset_id == asset_id,
                Alert.state != "resolved",
                Alert.severity != "info",
                ~Alert.dedup_key.startswith("metric:"),  # threshold alerts are metrics_store's
                ~Alert.dedup_key.startswith("zabbix:"),  # Zabbix problems are zabbix_sync's
            )
        )
    )
    opens, closes = plan(status, {a.severity for a in open_rows})
    for a in open_rows:
        if a.severity in closes:
            a.state, a.resolved_at, a.resolved_by_id = "resolved", now, None  # closed by itself
            audit(db, "alert_auto_resolve", "alerts", row_id=a.id)
            notify.queue(db, a, "resolved", now)
        elif a.severity == status:
            a.detail = reason  # keep the latest reason on the open alert
    if opens:
        name = db.scalar(select(Asset.name).where(Asset.id == asset_id)) or ""
        al = Alert(
            id=uuid.uuid4(),
            asset_id=asset_id,
            severity=opens,
            title=TITLE[opens].format(name=name)[:300],
            detail=reason,
            opened_at=now,
            dedup_key=_key(opens, asset_id),
        )
        db.add(al)
        audit(
            db,
            "alert_open",
            "alerts",
            row_id=al.id,
            diff={"after": {"severity": opens, "asset_id": str(asset_id)}},
        )
        notify.queue(db, al, "opened", now)


# ---- read / ack / resolve ---------------------------------------------------------------------


def list_alerts(
    db: Session,
    *,
    state: str | None,
    severity: str | None,
    q: str | None,
    asset_id: uuid.UUID | None,
    limit: int,
) -> list[tuple[Alert, str]]:
    stmt = select(Alert, Asset.name).join(Asset, Asset.id == Alert.asset_id)
    if state:
        stmt = stmt.where(Alert.state == state)
    if severity:
        stmt = stmt.where(Alert.severity == severity)
    if asset_id:
        stmt = stmt.where(Alert.asset_id == asset_id)
    if q and q.strip():
        term = "%" + q.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        stmt = stmt.where(
            or_(
                func.lower(Asset.name).like(term, escape="\\"),
                func.lower(Alert.title).like(term, escape="\\"),
            )
        )
    rows = db.execute(stmt.order_by(Alert.opened_at.desc(), Alert.id).limit(limit)).all()
    return [(a, n) for a, n in rows]


def _get(db: Session, alert_id: uuid.UUID) -> Alert:
    a = db.get(Alert, alert_id, with_for_update=True)
    if a is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบแจ้งเตือน")
    if a.state == "resolved":
        raise ApiError(409, "ALERT_RESOLVED", "แจ้งเตือนนี้ปิดไปแล้ว")
    return a


def ack(db: Session, alert_id: uuid.UUID, user: User, note: str | None) -> Alert:
    a = _get(db, alert_id)
    if a.state == "open":
        a.state, a.acked_at, a.acked_by_id = "ack", datetime.now(UTC), user.id
    if note:
        a.note = note
    audit(db, "alert_ack", "alerts", row_id=a.id, user_id=user.id, diff={"note": note} if note else None)
    db.commit()
    db.refresh(a)
    return a


def resolve(db: Session, alert_id: uuid.UUID, user: User, note: str | None) -> Alert:
    a = _get(db, alert_id)
    already = a.state == "resolved"
    a.state, a.resolved_at, a.resolved_by_id = "resolved", datetime.now(UTC), user.id
    if note:
        a.note = note
    audit(db, "alert_resolve", "alerts", row_id=a.id, user_id=user.id, diff={"note": note} if note else None)
    if not already:
        notify.queue(db, a, "resolved", a.resolved_at)
    db.commit()
    db.refresh(a)
    return a


# ---- maintenance windows ------------------------------------------------------------------------


def _watched_assets(db: Session, w: MaintenanceWindow) -> list[uuid.UUID]:
    """Assets whose status this window can change: the ones with checks, on its asset or floor."""
    ids = list(db.scalars(select(MonitorCheck.asset_id).where(MonitorCheck.enabled).distinct()))
    if w.asset_id is not None:
        return [i for i in ids if i == w.asset_id]
    return [i for i in ids if floor_of(db, i) == w.floor_id]


def _recompute(db: Session, w: MaintenanceWindow) -> None:
    from app.services import status  # status imports this module

    for aid in _watched_assets(db, w):
        status.recompute(db, aid)


def create_window(
    db: Session,
    *,
    asset_id: uuid.UUID | None,
    floor_id: uuid.UUID | None,
    starts_at: datetime,
    ends_at: datetime,
    reason: str,
    user: User,
) -> MaintenanceWindow:
    if asset_id is not None and db.get(Asset, asset_id) is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบอุปกรณ์")
    if floor_id is not None and db.get(Floor, floor_id) is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบชั้น")
    w = MaintenanceWindow(
        id=uuid.uuid4(),
        asset_id=asset_id,
        floor_id=floor_id,
        starts_at=starts_at,
        ends_at=ends_at,
        reason=reason,
        created_by_id=user.id,
    )
    db.add(w)
    audit(
        db,
        "maintenance_create",
        "maintenance_windows",
        row_id=w.id,
        user_id=user.id,
        diff={
            "after": {
                "asset_id": str(asset_id) if asset_id else None,
                "floor_id": str(floor_id) if floor_id else None,
                "starts_at": starts_at.isoformat(),
                "ends_at": ends_at.isoformat(),
                "reason": reason,
            }
        },
    )
    db.commit()
    db.refresh(w)
    _recompute(db, w)
    return w


def cancel_window(db: Session, window_id: uuid.UUID, user: User) -> None:
    w = db.get(MaintenanceWindow, window_id)
    if w is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบช่วงปิดปรับปรุง")
    if w.cancelled_at is not None:
        raise ApiError(409, "ALREADY_CANCELLED", "ยกเลิกไปแล้ว")
    w.cancelled_at, w.cancelled_by_id = datetime.now(UTC), user.id
    audit(db, "maintenance_cancel", "maintenance_windows", row_id=w.id, user_id=user.id)
    db.commit()
    _recompute(db, w)


def list_windows(db: Session, *, active: bool, now: datetime | None = None) -> list[MaintenanceWindow]:
    now = now or datetime.now(UTC)
    stmt = select(MaintenanceWindow)
    if active:
        stmt = stmt.where(MaintenanceWindow.cancelled_at.is_(None), MaintenanceWindow.ends_at > now)
    return list(db.scalars(stmt.order_by(MaintenanceWindow.starts_at.desc()).limit(500)))
