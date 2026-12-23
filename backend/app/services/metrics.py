"""Hourly rollups, raw-result retention and the uptime/latency series.

Raw results are kept RAW_DAYS; every finished hour is summed into check_rollups_hourly first, so charts
and uptime keep working after the raw rows are gone.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import Numeric, case, cast, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import Asset, CheckResult, CheckRollup, MonitorCheck

RAW_DAYS = 30
TZ_HOUR = "hour"


def _hour(dt: datetime) -> datetime:
    return dt.replace(minute=0, second=0, microsecond=0)


def rollup(db: Session, now: datetime) -> int:
    """Sum finished hours into rollups (upsert). Re-does the last two rolled hours to catch late results.
    Returns how many (check, hour) rows were written."""
    last = db.scalar(select(func.max(CheckRollup.hour)))
    hour = func.date_trunc(TZ_HOUR, CheckResult.at, "UTC")  # same hours whatever the session time zone
    q = select(
        CheckResult.check_id,
        hour.label("hour"),
        func.count().label("samples"),
        func.count().filter(CheckResult.ok).label("ok_samples"),
        func.round(cast(func.avg(CheckResult.latency_ms).filter(CheckResult.ok), Numeric(10, 2)), 2).label(
            "avg"
        ),
    ).where(CheckResult.at < _hour(now))
    if last is not None:
        q = q.where(CheckResult.at >= last - timedelta(hours=2))
    rows = db.execute(q.group_by(CheckResult.check_id, hour)).all()
    if not rows:
        return 0
    stmt = insert(CheckRollup).values(
        [
            {
                "check_id": r.check_id,
                "hour": r.hour,
                "samples": r.samples,
                "ok_samples": r.ok_samples,
                "avg_latency_ms": r.avg,
            }
            for r in rows
        ]
    )
    stmt = stmt.on_conflict_do_update(
        index_elements=[CheckRollup.check_id, CheckRollup.hour],
        set_={
            "samples": stmt.excluded.samples,
            "ok_samples": stmt.excluded.ok_samples,
            "avg_latency_ms": stmt.excluded.avg_latency_ms,
        },
    )
    db.execute(stmt)
    db.commit()
    return len(rows)


def purge(db: Session, now: datetime) -> int:
    """Delete raw results older than RAW_DAYS — only hours that are already rolled up."""
    cutoff = now - timedelta(days=RAW_DAYS)
    rolled_to = db.scalar(select(func.max(CheckRollup.hour)))
    if rolled_to is None:
        return 0
    done_to = rolled_to + timedelta(hours=1)  # the end of the last rolled hour
    res = db.execute(delete(CheckResult).where(CheckResult.at < min(cutoff, done_to)))
    db.commit()
    return int(getattr(res, "rowcount", 0) or 0)


def housekeep(db: Session, now: datetime) -> dict[str, int]:
    """The monitor process runs this every hour: roll up ping results, then purge old raw rows."""
    return {"rolled_hours": rollup(db, now), "purged": purge(db, now)}


@dataclass(frozen=True)
class Point:
    hour: datetime
    samples: int
    ok_samples: int
    avg_latency_ms: float | None


def series(db: Session, asset_id: uuid.UUID, hours: int, now: datetime) -> list[Point]:
    """Per hour over the asset's checks: raw results while they exist, rollups for older hours."""
    if db.get(Asset, asset_id) is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบอุปกรณ์")
    start = now - timedelta(hours=hours)
    raw_from = _hour(now - timedelta(days=RAW_DAYS))
    checks = select(MonitorCheck.id).where(MonitorCheck.asset_id == asset_id)
    out: dict[datetime, list[float]] = {}  # hour → [samples, ok, latency_sum_over_ok]

    def add(h: datetime, n: int, ok: int, avg: float | None) -> None:
        cur = out.setdefault(h, [0, 0, 0.0])
        cur[0] += n
        cur[1] += ok
        cur[2] += (avg or 0.0) * ok

    for r in db.execute(
        select(
            CheckRollup.hour,
            func.sum(CheckRollup.samples),
            func.sum(CheckRollup.ok_samples),
            func.sum(CheckRollup.avg_latency_ms * CheckRollup.ok_samples),
        )
        .where(
            CheckRollup.check_id.in_(checks), CheckRollup.hour >= _hour(start), CheckRollup.hour < raw_from
        )
        .group_by(CheckRollup.hour)
    ):
        add(r[0], int(r[1]), int(r[2]), (float(r[3]) / int(r[2])) if r[2] and r[3] is not None else None)
    hour = func.date_trunc(TZ_HOUR, CheckResult.at, "UTC")  # same hours whatever the session time zone
    for r in db.execute(
        select(
            hour,
            func.count(),
            func.count().filter(CheckResult.ok),
            func.sum(case((CheckResult.ok, CheckResult.latency_ms), else_=None)),
        )
        .where(
            CheckResult.check_id.in_(checks), CheckResult.at >= max(start, raw_from), CheckResult.at <= now
        )
        .group_by(hour)
    ):
        add(r[0], int(r[1]), int(r[2]), (float(r[3]) / int(r[2])) if r[2] and r[3] is not None else None)
    return [
        Point(h, int(v[0]), int(v[1]), round(v[2] / v[1], 2) if v[1] else None)
        for h, v in sorted(out.items())
    ]
