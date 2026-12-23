import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.db import get_db
from app.models import Fixture, Floor, Room, User
from app.schemas.location import (
    BuildingCreate,
    BuildingOut,
    FixtureCreate,
    FixtureOut,
    FixtureUpdate,
    FloorCreate,
    FloorDetail,
    FloorOut,
    FloorUpdate,
    RoomCreate,
    RoomOut,
    RoomUpdate,
    VersionIn,
)
from app.services import locations as svc

router = APIRouter(tags=["locations"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
PlanEdit = Annotated[User, Depends(require_perm("floorplan.edit"))]
FloorManage = Annotated[User, Depends(require_perm("floor.manage"))]
Ver = Annotated[VersionIn, Body()]


@router.get("/buildings", response_model=list[BuildingOut])
def list_buildings(db: DB, _: View) -> list[dict[str, Any]]:
    return svc.buildings(db)


@router.post("/buildings", response_model=BuildingOut, status_code=201)
def create_building(body: BuildingCreate, db: DB, user: FloorManage) -> dict[str, Any]:
    return svc.create_building(db, body, user)


@router.get("/floors/{floor_id}", response_model=FloorDetail)
def get_floor(floor_id: uuid.UUID, db: DB, _: View) -> dict[str, Any]:
    return svc.floor_detail(db, floor_id)


@router.post("/floors", response_model=FloorOut, status_code=201)
def create_floor(body: FloorCreate, db: DB, user: FloorManage) -> Floor:
    return svc.create_floor(db, body, user)


@router.patch("/floors/{floor_id}", response_model=FloorOut)
def update_floor(floor_id: uuid.UUID, body: FloorUpdate, db: DB, user: FloorManage) -> Floor:
    return svc.update_floor(db, floor_id, body, user)


@router.delete("/floors/{floor_id}", status_code=204)
def delete_floor(floor_id: uuid.UUID, body: Ver, db: DB, user: FloorManage) -> None:
    svc.delete_floor(db, floor_id, body.version, user)


@router.post("/rooms", response_model=RoomOut, status_code=201)
def create_room(body: RoomCreate, db: DB, user: PlanEdit) -> Room:
    return svc.create_room(db, body, user)


@router.patch("/rooms/{room_id}", response_model=RoomOut)
def update_room(room_id: uuid.UUID, body: RoomUpdate, db: DB, user: PlanEdit) -> Room:
    return svc.update_room(db, room_id, body, user)


@router.delete("/rooms/{room_id}", status_code=204)
def delete_room(room_id: uuid.UUID, body: Ver, db: DB, user: PlanEdit) -> None:
    svc.delete_room(db, room_id, body.version, user)


@router.post("/fixtures", response_model=FixtureOut, status_code=201)
def create_fixture(body: FixtureCreate, db: DB, user: PlanEdit) -> Fixture:
    return svc.create_fixture(db, body, user)


@router.patch("/fixtures/{fixture_id}", response_model=FixtureOut)
def update_fixture(fixture_id: uuid.UUID, body: FixtureUpdate, db: DB, user: PlanEdit) -> Fixture:
    return svc.update_fixture(db, fixture_id, body, user)


@router.delete("/fixtures/{fixture_id}", status_code=204)
def delete_fixture(fixture_id: uuid.UUID, body: Ver, db: DB, user: PlanEdit) -> None:
    svc.delete_fixture(db, fixture_id, body.version, user)
