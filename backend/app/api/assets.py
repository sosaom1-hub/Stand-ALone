import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import site_scope
from app.auth.deps import require_perm
from app.db import get_db
from app.models import Asset, AssetEvent, AssetType, User
from app.models.site import HQ_ID
from app.schemas.asset import (
    SORTABLE,
    AssetBulk,
    AssetBulkOut,
    AssetCreate,
    AssetDelete,
    AssetEventOut,
    AssetOut,
    AssetPage,
    AssetTypeOut,
    AssetUpdate,
    Lifecycle,
)
from app.services import assets as svc

router = APIRouter(tags=["assets"])
SORT_PATTERN = f"^-?({'|'.join(SORTABLE)})$"
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
AssetEdit = Annotated[User, Depends(require_perm("asset.edit"))]
AssetRestore = Annotated[User, Depends(require_perm("asset.restore"))]


def seen(db: Session, user: User, asset_id: uuid.UUID) -> Asset:
    """The asset, if it is at one of the user's sites; else as if it did not exist."""
    a = svc.get(db, asset_id)
    site_scope.see(user, a.site_id, "อุปกรณ์")
    return a


@router.get("/asset-types", response_model=list[AssetTypeOut])
def list_types(db: DB, _: View) -> list[AssetType]:
    return list(db.scalars(select(AssetType).order_by(AssetType.sort)))


@router.get("/assets", response_model=AssetPage)
def list_assets(
    db: DB,
    user: View,
    q: Annotated[str | None, Query(max_length=100)] = None,
    type: Annotated[str | None, Query(max_length=1000)] = None,  # noqa: A002 — public; "a,b" = any of them
    floor: Annotated[str | None, Query(max_length=2000)] = None,  # "a,b" = any of them
    room: uuid.UUID | None = None,
    status: Annotated[str | None, Query(max_length=200, pattern=svc.STATUS_LIST)] = None,  # "a,b" too
    is_asset: bool | None = None,
    lifecycle: Lifecycle | None = None,
    department: uuid.UUID | None = None,
    site: uuid.UUID | None = None,
    warranty_before: date | None = None,
    warranty_after: date | None = None,
    include_deleted: bool = False,
    placed: bool | None = None,
    sort: Annotated[str, Query(pattern=SORT_PATTERN)] = "name",
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> AssetPage:
    tq = svc.TableQuery(
        q=q,
        type_code=type,
        floor_ids=svc.floor_list(floor),
        room_id=room,
        status=status,
        is_asset=is_asset,
        lifecycle=lifecycle,
        department_id=department,
        site_id=site,
        sites=site_scope.sites_of(user),
        warranty_before=warranty_before,
        warranty_after=warranty_after,
        include_deleted=include_deleted,
        placed=placed,
        sort=sort,
        page=page,
        page_size=page_size,
    )
    rows, total = svc.table(db, tq)
    return AssetPage(items=rows, total=total, page=page, page_size=page_size)


@router.patch("/assets/bulk", response_model=AssetBulkOut)
def bulk_update(body: AssetBulk, db: DB, user: AssetEdit) -> AssetBulkOut:
    """Declared before /assets/{asset_id} so "bulk" is never read as an id."""
    return AssetBulkOut(items=[AssetOut.model_validate(a) for a in svc.bulk_update(db, body, user)])


@router.post("/assets", response_model=AssetOut, status_code=201)
def create_asset(body: AssetCreate, db: DB, user: AssetEdit) -> Asset:
    site_scope.check(user, body.site_id or HQ_ID)
    return svc.create(db, body, user)


@router.get("/assets/{asset_id}", response_model=AssetOut)
def get_asset(asset_id: uuid.UUID, db: DB, user: View) -> Asset:
    return seen(db, user, asset_id)


@router.patch("/assets/{asset_id}", response_model=AssetOut)
def update_asset(asset_id: uuid.UUID, body: AssetUpdate, db: DB, user: AssetEdit) -> Asset:
    seen(db, user, asset_id)
    return svc.update(db, asset_id, body, user)


@router.delete("/assets/{asset_id}", status_code=204)
def delete_asset(asset_id: uuid.UUID, body: Annotated[AssetDelete, Body()], db: DB, user: AssetEdit) -> None:
    seen(db, user, asset_id)
    svc.soft_delete(db, asset_id, body, user)


@router.post("/assets/{asset_id}/restore", response_model=AssetOut)
def restore_asset(asset_id: uuid.UUID, db: DB, user: AssetRestore) -> Asset:
    return svc.restore(db, asset_id, user)


@router.get("/assets/{asset_id}/events", response_model=list[AssetEventOut])
def asset_events(asset_id: uuid.UUID, db: DB, user: View) -> list[AssetEvent]:
    seen(db, user, asset_id)
    return svc.events(db, asset_id)
