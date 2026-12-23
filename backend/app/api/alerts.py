import uuid
from collections.abc import Iterable
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.db import get_db
from app.models import Alert, Asset, User
from app.schemas.alerts import AlertAction, AlertOut, AlertState, Severity, WindowIn, WindowOut
from app.services import alerting as svc

router = APIRouter(tags=["alerts"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
Ack = Annotated[User, Depends(require_perm("alert.ack"))]
Config = Annotated[User, Depends(require_perm("monitoring.config"))]


def _names(db: Session, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    want = {i for i in ids if i}
    if not want:
        return {}
    return {u.id: u.display_name for u in db.scalars(select(User).where(User.id.in_(want)))}


def _one(db: Session, a: Alert) -> AlertOut:
    name = db.scalar(select(Asset.name).where(Asset.id == a.asset_id)) or ""
    return AlertOut.of(a, name, _names(db, [a.acked_by_id, a.resolved_by_id]))


@router.get("/alerts", response_model=list[AlertOut])
def list_alerts(
    db: DB,
    _: View,
    state: AlertState | None = None,
    severity: Severity | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    asset_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> list[AlertOut]:
    rows = svc.list_alerts(db, state=state, severity=severity, q=q, asset_id=asset_id, limit=limit)
    names = _names(db, [i for a, _ in rows for i in (a.acked_by_id, a.resolved_by_id)])
    return [AlertOut.of(a, n, names) for a, n in rows]


@router.post("/alerts/{alert_id}/ack", response_model=AlertOut)
def ack(alert_id: uuid.UUID, body: AlertAction, db: DB, user: Ack) -> AlertOut:
    return _one(db, svc.ack(db, alert_id, user, body.note))


@router.post("/alerts/{alert_id}/resolve", response_model=AlertOut)
def resolve(alert_id: uuid.UUID, body: AlertAction, db: DB, user: Ack) -> AlertOut:
    return _one(db, svc.resolve(db, alert_id, user, body.note))


@router.get("/maintenance-windows", response_model=list[WindowOut])
def list_windows(db: DB, _: View, active: bool = False) -> list[WindowOut]:
    rows = svc.list_windows(db, active=active)
    names = _names(db, [w.created_by_id for w in rows])
    return [WindowOut.of(w, names) for w in rows]


@router.post("/maintenance-windows", response_model=WindowOut, status_code=201)
def create_window(body: WindowIn, db: DB, user: Config) -> WindowOut:
    w = svc.create_window(
        db,
        asset_id=body.asset_id,
        floor_id=body.floor_id,
        starts_at=body.starts_at,
        ends_at=body.ends_at,
        reason=body.reason,
        user=user,
    )
    return WindowOut.of(w, _names(db, [w.created_by_id]))


@router.delete("/maintenance-windows/{window_id}", status_code=204)
def cancel_window(window_id: uuid.UUID, db: DB, user: Config) -> None:
    """Cancels (keeps the record). Never a hard delete."""
    svc.cancel_window(db, window_id, user)
