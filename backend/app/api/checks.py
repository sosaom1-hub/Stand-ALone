import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Query
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.api.assets import seen
from app.auth.deps import require_perm
from app.db import get_db
from app.models import CheckResult, MonitorCheck, User
from app.monitor.runner import run_probe
from app.schemas.check import CheckCreate, CheckOut, CheckUpdate, ResultOut
from app.schemas.location import VersionIn
from app.services import checks as svc

router = APIRouter(tags=["monitoring"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
MonitoringConfig = Annotated[User, Depends(require_perm("monitoring.config"))]


@router.get("/assets/{asset_id}/checks", response_model=list[CheckOut])
def list_checks(asset_id: uuid.UUID, db: DB, user: View) -> list[MonitorCheck]:
    seen(db, user, asset_id)
    return svc.list_for_asset(db, asset_id)


@router.post("/assets/{asset_id}/checks", response_model=CheckOut, status_code=201)
def create_check(asset_id: uuid.UUID, body: CheckCreate, db: DB, user: MonitoringConfig) -> MonitorCheck:
    return svc.create(db, asset_id, body, user)


@router.patch("/checks/{check_id}", response_model=CheckOut)
def update_check(check_id: uuid.UUID, body: CheckUpdate, db: DB, user: MonitoringConfig) -> MonitorCheck:
    return svc.update(db, check_id, body, user)


@router.delete("/checks/{check_id}", status_code=204)
def delete_check(
    check_id: uuid.UUID, body: Annotated[VersionIn, Body()], db: DB, user: MonitoringConfig
) -> None:
    svc.delete(db, check_id, body.version, user)


@router.get("/checks/{check_id}/results", response_model=list[ResultOut])
def check_results(
    check_id: uuid.UUID, db: DB, _: View, hours: Annotated[int, Query(ge=1, le=24 * 30)] = 24
) -> list[CheckResult]:
    return svc.results(db, check_id, hours)


@router.post("/checks/{check_id}/run", response_model=ResultOut)
async def run_check_now(check_id: uuid.UUID, db: DB, _: MonitoringConfig) -> CheckResult:
    """Probe once right now (the 'test' button) and store the result."""
    spec = await run_in_threadpool(svc.spec, db, check_id)
    result = await run_probe(spec)
    return await run_in_threadpool(svc.record, db, check_id, result)
