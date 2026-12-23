import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.assets import seen
from app.auth.deps import require_perm
from app.db import get_db
from app.models import User
from app.schemas.status import HealthOut, MetricsOut, PointOut, StatusListOut, StatusOut
from app.services import metrics
from app.services import status as svc

router = APIRouter(tags=["monitoring"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]


@router.get("/status", response_model=StatusListOut)
def statuses(db: DB, _: View, floor_id: Annotated[uuid.UUID | None, Query()] = None) -> StatusListOut:
    """Current status of assets that have one (others are 'nodata'), and whether the checker is running."""
    return StatusListOut(
        assets=[StatusOut.model_validate(v) for v in svc.list_statuses(db, floor_id)],
        monitor=HealthOut.model_validate(svc.health(db)),
    )


@router.get("/assets/{asset_id}/status", response_model=StatusOut)
def asset_status(asset_id: uuid.UUID, db: DB, user: View) -> StatusOut:
    seen(db, user, asset_id)
    return StatusOut.model_validate(svc.get(db, asset_id))


@router.get("/monitor/health", response_model=HealthOut)
def monitor_health(db: DB, _: View) -> HealthOut:
    return HealthOut.model_validate(svc.health(db))


@router.get("/assets/{asset_id}/metrics", response_model=MetricsOut)
def asset_metrics(
    asset_id: uuid.UUID, db: DB, user: View, hours: Annotated[int, Query(ge=1, le=24 * 365)] = 24
) -> MetricsOut:
    """Uptime and latency per hour over all of the asset's checks (charts in the drawer)."""
    seen(db, user, asset_id)
    pts = metrics.series(db, asset_id, hours, datetime.now(UTC))
    n = sum(p.samples for p in pts)
    ok = sum(p.ok_samples for p in pts)
    return MetricsOut(
        hours=hours,
        samples=n,
        ok_samples=ok,
        uptime_pct=round(100 * ok / n, 2) if n else None,
        points=[PointOut.model_validate(p) for p in pts],
    )
