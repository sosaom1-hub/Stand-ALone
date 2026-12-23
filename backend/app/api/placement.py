import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Depends
from sqlalchemy.orm import Session

from app.auth import site_scope
from app.auth.deps import require_perm
from app.db import get_db
from app.models import Asset, User
from app.schemas.placement import PlacementIn, PlacementOut, RackLabelIn, RackOut, RackSwap, RackUpdate
from app.services import placement as svc

router = APIRouter(tags=["placement"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
Move = Annotated[User, Depends(require_perm("placement.move"))]
AssetEdit = Annotated[User, Depends(require_perm("asset.edit"))]


@router.get("/assets/{asset_id}/placement", response_model=PlacementOut)
def get_placement(asset_id: uuid.UUID, db: DB, user: View) -> PlacementOut:
    a = db.get(Asset, asset_id)
    if a is not None:
        site_scope.see(user, a.site_id, "ทรัพย์สิน")
    return svc.get_placement(db, asset_id)


@router.put("/assets/{asset_id}/placement", response_model=PlacementOut)
def set_placement(
    asset_id: uuid.UUID, body: Annotated[PlacementIn, Body()], db: DB, user: Move
) -> PlacementOut:
    a = db.get(Asset, asset_id)
    if a is not None:  # (an unknown id: the service says 404)
        site_scope.check(user, a.site_id)
    return svc.move(db, asset_id, body, user)


def _rack_site(db: Session, user: User, rack_id: uuid.UUID, write: bool) -> None:
    """a rack is the site of its asset (an unknown id: the service says 404)."""
    a = db.get(Asset, rack_id)
    if a is None:
        return
    if write:
        site_scope.check(user, a.site_id)
    else:
        site_scope.see(user, a.site_id, "ตู้แร็ค")


@router.get("/racks/{rack_id}", response_model=RackOut)
def get_rack(rack_id: uuid.UUID, db: DB, user: View) -> RackOut:
    _rack_site(db, user, rack_id, False)
    return svc.rack_view(db, rack_id)


@router.patch("/racks/{rack_id}", response_model=RackOut)
def update_rack(rack_id: uuid.UUID, body: RackUpdate, db: DB, user: Move) -> RackOut:
    _rack_site(db, user, rack_id, True)
    return svc.set_capacity(db, rack_id, body.u_capacity, user)


@router.patch("/racks/{rack_id}/label", response_model=RackOut)
def update_rack_label(rack_id: uuid.UUID, body: RackLabelIn, db: DB, user: AssetEdit) -> RackOut:
    _rack_site(db, user, rack_id, True)
    return svc.set_label(db, rack_id, body.title, body.subtitle, user)


@router.post("/racks/{rack_id}/swap", response_model=RackOut)
def swap_in_rack(rack_id: uuid.UUID, body: RackSwap, db: DB, user: Move) -> RackOut:
    _rack_site(db, user, rack_id, True)
    return svc.swap(db, rack_id, body.a, body.a_version, body.b, body.b_version, user)
