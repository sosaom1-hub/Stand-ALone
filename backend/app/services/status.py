"""Asset status: recompute from results (rules: app/monitor/status.py), read with staleness, heartbeat."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Asset, AssetPlacement, AssetStatus, CheckResult, MonitorCheck, MonitorHeartbeat
from app.monitor.status import STALE_FACTOR, WARN_RUN, CheckState, Sample, asset_status, check_status
from app.services import alerting

ALIVE_WITHIN_S = 45  # the checker beats every ~10 s; three missed beats = stopped
LABEL = {"icmp": "ping", "tcp": "TCP", "http": "HTTP", "zabbix": "Zabbix"}


def _label(c: MonitorCheck) -> str:
    return f"{LABEL.get(c.kind, c.kind)} {c.port}" if c.kind == "tcp" else LABEL.get(c.kind, c.kind)


def _enabled_checks(db: Session, asset_id: uuid.UUID) -> list[MonitorCheck]:
    return list(
        db.scalars(select(MonitorCheck).where(MonitorCheck.asset_id == asset_id, MonitorCheck.enabled))
    )


def _state(db: Session, c: MonitorCheck, now: datetime) -> CheckState:
    rows = db.scalars(
        select(CheckResult)
        .where(CheckResult.check_id == c.id)
        .order_by(CheckResult.at.desc())
        .limit(max(c.fail_threshold, WARN_RUN) + 1)
    ).all()
    samples = [Sample(ok=r.ok, latency_ms=r.latency_ms, at=r.at, detail=r.detail) for r in rows]
    return check_status(
        samples,
        fail_threshold=c.fail_threshold,
        warn_latency_ms=c.warn_latency_ms,
        interval_s=c.interval_s,
        now=now,
        label=_label(c),
    )


def recompute(db: Session, asset_id: uuid.UUID, now: datetime | None = None) -> AssetStatus:
    """Work out the asset's status from its enabled checks and save it.
    `since` only moves when the status changes."""
    now = now or datetime.now(UTC)
    checks = _enabled_checks(db, asset_id)
    st = asset_status([_state(db, c, now) for c in checks])
    win = alerting.active_window(db, asset_id, now) if checks else None
    if win is not None:  # planned work: say so, and never alert
        st = CheckState("maintenance", alerting.window_reason(win), st.last_at)
    alerting.sync(db, asset_id, st.status if checks else "unwatched", st.reason, now)
    row = db.get(AssetStatus, asset_id)
    if row is None:
        row = AssetStatus(asset_id=asset_id, status=st.status, since=now)
        db.add(row)
    elif row.status != st.status:
        row.status, row.since = st.status, now
    row.reason, row.last_check_at = st.reason, st.last_at
    db.commit()
    db.refresh(row)
    return row


@dataclass(frozen=True)
class StatusView:
    asset_id: uuid.UUID
    status: str
    since: datetime | None
    last_check_at: datetime | None
    reason: str


def _view(row: AssetStatus, min_interval: int | None, now: datetime) -> StatusView:
    """What to show: an old result can't vouch for the device any more (the checker may have stopped)."""
    if min_interval is None:
        return StatusView(row.asset_id, "nodata", row.since, row.last_check_at, "ยังไม่ได้ตั้งค่าการตรวจ")
    if (
        row.status in ("ok", "warn", "down")
        and row.last_check_at is not None
        and now - row.last_check_at > timedelta(seconds=STALE_FACTOR * min_interval)
    ):
        minutes = max(1, round((now - row.last_check_at).total_seconds() / 60))
        return StatusView(
            row.asset_id,
            "nodata",
            row.since,
            row.last_check_at,
            f"ไม่มีผลตรวจใหม่ {minutes} นาที (ตัวตรวจอาจหยุดทำงาน)",
        )
    return StatusView(row.asset_id, row.status, row.since, row.last_check_at, row.reason)


def _intervals(db: Session, asset_ids: list[uuid.UUID] | None) -> dict[uuid.UUID, int]:
    q = select(MonitorCheck.asset_id, MonitorCheck.interval_s).where(MonitorCheck.enabled)
    if asset_ids is not None:
        q = q.where(MonitorCheck.asset_id.in_(asset_ids))
    out: dict[uuid.UUID, int] = {}
    for aid, iv in db.execute(q):
        out[aid] = min(out.get(aid, iv), iv)
    return out


def get(db: Session, asset_id: uuid.UUID, now: datetime | None = None) -> StatusView:
    now = now or datetime.now(UTC)
    row = db.get(AssetStatus, asset_id)
    if row is None:
        return StatusView(asset_id, "nodata", None, None, "ยังไม่ได้ตั้งค่าการตรวจ")
    return _view(row, _intervals(db, [asset_id]).get(asset_id), now)


def list_statuses(
    db: Session, floor_id: uuid.UUID | None = None, now: datetime | None = None
) -> list[StatusView]:
    """Statuses of live, monitored assets (optionally those placed on one floor). Others are left out."""
    now = now or datetime.now(UTC)
    q = select(AssetStatus).join(Asset, Asset.id == AssetStatus.asset_id).where(Asset.deleted_at.is_(None))
    if floor_id is not None:
        q = q.join(AssetPlacement, AssetPlacement.asset_id == Asset.id).where(
            AssetPlacement.floor_id == floor_id
        )
    rows = list(db.scalars(q))
    intervals = _intervals(db, [r.asset_id for r in rows])
    # only monitored devices: one whose checks were all removed has nothing to report
    return [_view(r, intervals[r.asset_id], now) for r in rows if r.asset_id in intervals]


# ---- heartbeat ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Health:
    alive: bool
    beat_at: datetime | None
    started_at: datetime | None
    checks: int
    host: str | None


def beat(
    db: Session, *, pid: int, host: str, started_at: datetime, checks: int, now: datetime | None = None
) -> None:
    now = now or datetime.now(UTC)
    db.merge(
        MonitorHeartbeat(id=1, beat_at=now, started_at=started_at, pid=pid, host=host[:255], checks=checks)
    )
    db.commit()


def health(db: Session, now: datetime | None = None) -> Health:
    now = now or datetime.now(UTC)
    hb = db.get(MonitorHeartbeat, 1)
    if hb is None:
        return Health(False, None, None, 0, None)
    db.refresh(hb)
    alive = now - hb.beat_at <= timedelta(seconds=ALIVE_WITHIN_S)
    return Health(alive, hb.beat_at, hb.started_at, hb.checks, hb.host)
