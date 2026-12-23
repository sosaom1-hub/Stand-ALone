"""The home page summary. One query per section; nothing per row."""

from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Alert, Asset, AssetEvent, AssetStatus, AssetType, Floor, MonitorHeartbeat, User
from app.monitor.status import STALE_FACTOR

TZ = ZoneInfo(get_settings().timezone)  # local time of the company (TIMEZONE in .env)
STATUSES = ("ok", "warn", "down", "nodata", "maintenance", "unmonitored")

# One row per live asset with the status the UI would show (stale = nodata; no enabled check = unmonitored)
# and the floor it counts on (a rack's contents on the rack's floor; a waiting item on its starting floor).
_ROWS = text(
    """
WITH iv AS (SELECT asset_id, min(interval_s) AS iv FROM monitor_checks WHERE enabled GROUP BY asset_id)
SELECT a.type_code, a.is_asset, a.lifecycle, a.warranty_end, a.site_id,
  CASE WHEN iv.asset_id IS NULL THEN 'unmonitored'
       WHEN s.asset_id IS NULL THEN 'nodata'
       WHEN s.status IN ('ok', 'warn', 'down') AND s.last_check_at IS NOT NULL
            AND s.last_check_at < :now - make_interval(secs => :stale * iv.iv) THEN 'nodata'
       ELSE s.status END AS st,
  COALESCE(p.floor_id, cp.floor_id, sf.id) AS floor_id,
  (COALESCE(p.floor_id, cp.floor_id) IS NULL AND sf.id IS NOT NULL) AS waiting
FROM assets a
LEFT JOIN iv ON iv.asset_id = a.id
LEFT JOIN asset_status s ON s.asset_id = a.id
LEFT JOIN asset_placements p ON p.asset_id = a.id
LEFT JOIN asset_placements cp ON cp.asset_id = p.container_id
LEFT JOIN floors sf ON COALESCE(p.floor_id, cp.floor_id) IS NULL
                   AND sf.level = (a.extra ->> 'start_floor')::int
WHERE a.deleted_at IS NULL
"""
)


def by_site(db: Session, now: datetime | None = None) -> dict[Any, dict[str, int]]:
    """Per site: devices showing ขัดข้อง (down) and เฝ้าระวัง (warn), by the home page's rule."""
    out: dict[Any, dict[str, int]] = {}
    for r in db.execute(_ROWS, {"now": now or datetime.now(UTC), "stale": STALE_FACTOR}).all():
        if r.st in ("down", "warn"):
            n = out.setdefault(r.site_id, {"down": 0, "warn": 0})
            n[r.st] += 1
    return out


def _counts() -> dict[str, int]:
    return {k: 0 for k in STATUSES} | {"total": 0}


def summary(db: Session, now: datetime | None = None, sites: frozenset[Any] | None = None) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    today = now.astimezone(TZ).date()  # 'within 90 days' counts in Thai calendar days
    rows = db.execute(_ROWS, {"now": now, "stale": STALE_FACTOR}).all()

    by_type: dict[str, dict[str, int]] = {}
    by_floor: dict[Any, dict[str, int]] = {}
    totals = _counts()
    is_asset: Counter[str] = Counter()
    life: Counter[str] = Counter()
    warranty = 0
    for r in rows:
        if sites is not None and r.site_id not in sites:
            continue
        for bucket in (totals, by_type.setdefault(r.type_code, _counts())):
            bucket[r.st] += 1
            bucket["total"] += 1
        if r.floor_id is not None:
            f = by_floor.setdefault(r.floor_id, _counts() | {"waiting": 0})
            f[r.st] += 1
            f["total"] += 1
            f["waiting"] += int(bool(r.waiting))
        is_asset["true" if r.is_asset else "false"] += 1
        life[r.lifecycle] += 1
        if r.warranty_end is not None and today <= r.warranty_end <= today + timedelta(days=90):
            warranty += 1

    names = {code: name for code, name in db.execute(select(AssetType.code, AssetType.name_th))}
    floors = db.scalars(select(Floor).order_by(Floor.level)).all()
    open_count = db.scalar(select(func.count()).select_from(Alert).where(Alert.state != "resolved")) or 0
    alerts = db.execute(
        select(Alert, Asset.name)
        .join(Asset, Asset.id == Alert.asset_id)
        .where(Alert.state != "resolved")
        .order_by(Alert.opened_at.desc(), Alert.id)
        .limit(5)
    ).all()
    changes = db.execute(
        select(AssetEvent.at, AssetEvent.kind, AssetEvent.asset_id, Asset.name, User.display_name)
        .join(Asset, Asset.id == AssetEvent.asset_id)
        .outerjoin(User, User.id == AssetEvent.user_id)
        .order_by(AssetEvent.at.desc(), AssetEvent.id)
        .limit(10)
    ).all()
    updated = db.execute(
        select(
            select(func.max(Asset.updated_at)).scalar_subquery(),
            select(func.max(AssetEvent.at)).scalar_subquery(),
            select(func.max(AssetStatus.last_check_at)).scalar_subquery(),
        )
    ).one()
    beat = db.scalar(select(MonitorHeartbeat.beat_at).where(MonitorHeartbeat.id == 1))

    return {
        "generated_at": now,
        "data_updated_at": max((t for t in updated if t is not None), default=None),
        "monitor_heartbeat_at": beat,
        "totals": {
            "assets": totals["total"],
            **{k: totals[k] for k in STATUSES},
            "open_alerts": open_count,
            "warranty_90d": warranty,
            "not_asset": is_asset["false"],
        },
        "by_type": sorted(
            ({"type": code, "name": names.get(code, code), **c} for code, c in by_type.items()),
            key=lambda x: (-x["total"], x["type"]),
        ),
        "by_floor": [
            {
                "floor_id": f.id,
                "level": f.level,
                "name": f.name,
                **by_floor.get(f.id, _counts() | {"waiting": 0}),
            }
            for f in floors
        ],
        "by_is_asset": {"true": is_asset["true"], "false": is_asset["false"]},
        "by_lifecycle": dict(life),
        "open_alerts": [
            {
                "id": a.id,
                "asset_id": a.asset_id,
                "asset_name": n,
                "severity": a.severity,
                "title": a.title,
                "state": a.state,
                "opened_at": a.opened_at,
            }
            for a, n in alerts
        ],
        "recent_changes": [
            {
                "at": c.at,
                "kind": c.kind,
                "asset_id": c.asset_id,
                "asset_name": c.name,
                "user_name": c.display_name,
            }
            for c in changes
        ],
    }
