"""Buildings / floors / rooms / fixtures. Geometry is in metres, origin at the plan's top-left corner."""

import uuid
from typing import Any

from sqlalchemy import exists, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit
from app.errors import ApiError
from app.models import AssetPlacement, Building, Fixture, Floor, Rack, Room, User
from app.models.site import HQ_ID
from app.schemas.location import (
    BuildingCreate,
    FixtureCreate,
    FixtureOut,
    FixtureUpdate,
    FloorCreate,
    FloorOut,
    FloorUpdate,
    RoomCreate,
    RoomOut,
    RoomUpdate,
)
from app.schemas.placement import AssetBrief, PlacedAsset
from app.services import placement, plan_images
from app.services.common import check_version, not_found, version_conflict

EPS = 1e-6


def _out_of_bounds(msg: str) -> ApiError:
    return ApiError(422, "OUT_OF_BOUNDS", msg)


def _inside(f: Floor, x: float, y: float) -> bool:
    return -EPS <= x <= f.width_m + EPS and -EPS <= y <= f.depth_m + EPS


def _floor(db: Session, floor_id: uuid.UUID) -> Floor:
    f = db.get(Floor, floor_id)
    if f is None:
        raise not_found("ชั้น")
    return f


def _commit(db: Session, obj: Any, out: Any) -> None:
    try:
        db.commit()
    except StaleDataError:
        db.rollback()
        db.refresh(obj)
        raise version_conflict(obj, out) from None


# ---- read ----


def buildings(db: Session) -> list[dict[str, Any]]:
    out = []
    for b in db.scalars(select(Building).order_by(Building.sort, Building.code)):
        floors = db.scalars(select(Floor).where(Floor.building_id == b.id).order_by(Floor.level)).all()
        out.append({"id": b.id, "code": b.code, "name": b.name, "site_id": b.site_id, "floors": floors})
    return out


def create_building(db: Session, body: BuildingCreate, user: User) -> dict[str, Any]:
    """A new building with no floors yet; its floors are added with create_floor."""
    from app.services import sites  # here: avoids an import cycle

    site_id = sites.live(db, body.site_id or HQ_ID).id
    b = Building(id=uuid.uuid4(), code=body.code, name=body.name, site_id=site_id)
    db.add(b)
    audit(db, "created", "buildings", row_id=b.id, user_id=user.id, diff=body.model_dump(mode="json"))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "DUPLICATE_CODE", f"มีอาคารรหัส {body.code} อยู่แล้ว") from None
    return {"id": b.id, "code": b.code, "name": b.name, "site_id": b.site_id, "floors": []}


def floor_detail(db: Session, floor_id: uuid.UUID) -> dict[str, Any]:
    f = _floor(db, floor_id)
    rooms = db.scalars(select(Room).where(Room.floor_id == f.id).order_by(Room.name)).all()
    fixtures = db.scalars(
        select(Fixture).where(Fixture.floor_id == f.id).order_by(Fixture.kind, Fixture.id)
    ).all()
    assets = [
        PlacedAsset(asset=AssetBrief.model_validate(a), placement=placement.to_out(db, a.id, p))
        for a, p in placement.floor_assets(db, f.id)
    ]
    ids = [x.asset.id for x in assets]
    rows = list(db.scalars(select(Rack).where(Rack.asset_id.in_(ids))))
    racks = {str(r.asset_id): r.u_capacity for r in rows}
    labels = {
        str(r.asset_id): {"title": r.title, "subtitle": r.subtitle} for r in rows if r.title or r.subtitle
    }
    return {
        "floor": f,
        "rooms": rooms,
        "fixtures": fixtures,
        "assets": assets,
        "racks": racks,
        "rack_labels": labels,
        "plan_image": plan_images.active_for_floor(db, f.id),
    }


# ---- floors ----


def create_floor(db: Session, body: FloorCreate, user: User) -> Floor:
    if db.get(Building, body.building_id) is None:
        raise not_found("อาคาร")
    f = Floor(id=uuid.uuid4(), **body.model_dump())
    db.add(f)
    audit(db, "created", "floors", row_id=f.id, user_id=user.id, diff=body.model_dump(mode="json"))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "DUPLICATE_LEVEL", f"อาคารนี้มีชั้น {body.level} อยู่แล้ว") from None
    db.refresh(f)
    return f


def _content_extent(db: Session, f: Floor) -> tuple[float, float]:
    xs, ys = [0.0], [0.0]
    for (poly,) in db.execute(select(Room.polygon).where(Room.floor_id == f.id)):
        xs += [p[0] for p in poly]
        ys += [p[1] for p in poly]
    mx, my = db.execute(
        select(func.max(Fixture.x_m), func.max(Fixture.y_m)).where(Fixture.floor_id == f.id)
    ).one()
    px, py = db.execute(
        select(func.max(AssetPlacement.x_m), func.max(AssetPlacement.y_m)).where(
            AssetPlacement.floor_id == f.id
        )
    ).one()
    return max(xs + [mx or 0, px or 0]), max(ys + [my or 0, py or 0])


def update_floor(db: Session, floor_id: uuid.UUID, body: FloorUpdate, user: User) -> Floor:
    f = _floor(db, floor_id)
    check_version(f, body.version, FloorOut)
    changes = body.model_dump(exclude_unset=True, exclude={"version"}, exclude_none=True)
    max_x, max_y = _content_extent(db, f)
    if changes.get("width_m", f.width_m) + EPS < max_x or changes.get("depth_m", f.depth_m) + EPS < max_y:
        raise ApiError(409, "OUT_OF_BOUNDS", f"ย่อชั้นไม่ได้ มีห้อง/วัตถุอยู่ถึง {max_x:.2f} × {max_y:.2f} m")
    for k, v in changes.items():
        setattr(f, k, v)
    audit(db, "updated", "floors", row_id=f.id, user_id=user.id, diff=changes)
    _commit(db, f, FloorOut)
    db.refresh(f)
    return f


def delete_floor(db: Session, floor_id: uuid.UUID, version: int, user: User) -> None:
    f = _floor(db, floor_id)
    check_version(f, version, FloorOut)
    busy = any(
        db.scalar(select(exists().where(c == f.id)))
        for c in (Room.floor_id, Fixture.floor_id, AssetPlacement.floor_id)
    )
    if busy:
        raise ApiError(409, "FLOOR_NOT_EMPTY", "ลบชั้นไม่ได้ ต้องย้ายอุปกรณ์และลบห้อง/วัตถุบนชั้นนี้ออกก่อน")
    audit(db, "deleted", "floors", row_id=f.id, user_id=user.id, diff={"level": f.level, "name": f.name})
    db.delete(f)
    db.commit()


# ---- rooms ----


def _check_polygon(f: Floor, poly: list[Any]) -> None:
    if not all(_inside(f, x, y) for x, y in poly):
        raise _out_of_bounds(f"ทุกจุดของห้องต้องอยู่ในพื้นที่ชั้น ({f.width_m} × {f.depth_m} m)")


def _room(db: Session, room_id: uuid.UUID) -> Room:
    r = db.get(Room, room_id)
    if r is None:
        raise not_found("ห้อง")
    return r


def create_room(db: Session, body: RoomCreate, user: User) -> Room:
    f = _floor(db, body.floor_id)
    _check_polygon(f, body.polygon)
    data = body.model_dump(mode="json")
    r = Room(id=uuid.uuid4(), **{**data, "floor_id": f.id})
    db.add(r)
    audit(db, "created", "rooms", row_id=r.id, user_id=user.id, diff=data)
    db.commit()
    db.refresh(r)
    return r


def update_room(db: Session, room_id: uuid.UUID, body: RoomUpdate, user: User) -> Room:
    r = _room(db, room_id)
    check_version(r, body.version, RoomOut)
    changes = body.model_dump(mode="json", exclude_unset=True, exclude={"version"})
    if changes.get("polygon"):
        _check_polygon(_floor(db, r.floor_id), changes["polygon"])
    lx, ly = changes.get("label_x_m"), changes.get("label_y_m")
    if lx is not None and ly is not None and not _inside(_floor(db, r.floor_id), lx, ly):
        raise _out_of_bounds("ป้ายชื่อห้องต้องอยู่ในพื้นที่ชั้น")
    for k, v in changes.items():
        if v is not None or k in ("color", "label_th", "label_en", "label_x_m", "label_y_m"):
            setattr(r, k, v)
    audit(db, "updated", "rooms", row_id=r.id, user_id=user.id, diff=changes)
    _commit(db, r, RoomOut)
    db.refresh(r)
    return r


def delete_room(db: Session, room_id: uuid.UUID, version: int, user: User) -> None:
    r = _room(db, room_id)
    check_version(r, version, RoomOut)
    audit(db, "deleted", "rooms", row_id=r.id, user_id=user.id, diff={"name": r.name, "polygon": r.polygon})
    db.delete(r)
    db.commit()


# ---- fixtures ----


def _fixture(db: Session, fixture_id: uuid.UUID) -> Fixture:
    x = db.get(Fixture, fixture_id)
    if x is None:
        raise not_found("วัตถุ")
    return x


def _check_fixture(db: Session, f: Floor, x: float, y: float, room_id: uuid.UUID | None) -> None:
    if not _inside(f, x, y):
        raise _out_of_bounds(f"ตำแหน่งต้องอยู่ในพื้นที่ชั้น ({f.width_m} × {f.depth_m} m)")
    if room_id is not None:
        r = db.get(Room, room_id)
        if r is None or r.floor_id != f.id:
            raise ApiError(422, "ROOM_NOT_ON_FLOOR", "ห้องที่เลือกไม่ได้อยู่บนชั้นนี้")


def create_fixture(db: Session, body: FixtureCreate, user: User) -> Fixture:
    f = _floor(db, body.floor_id)
    _check_fixture(db, f, body.x_m, body.y_m, body.room_id)
    x = Fixture(id=uuid.uuid4(), **body.model_dump())
    db.add(x)
    audit(db, "created", "fixtures", row_id=x.id, user_id=user.id, diff=body.model_dump(mode="json"))
    db.commit()
    db.refresh(x)
    return x


def update_fixture(db: Session, fixture_id: uuid.UUID, body: FixtureUpdate, user: User) -> Fixture:
    x = _fixture(db, fixture_id)
    check_version(x, body.version, FixtureOut)
    changes = body.model_dump(exclude_unset=True, exclude={"version"})
    changes = {k: v for k, v in changes.items() if v is not None or k == "room_id"}
    _check_fixture(
        db,
        _floor(db, x.floor_id),
        changes.get("x_m", x.x_m),
        changes.get("y_m", x.y_m),
        changes.get("room_id", x.room_id),
    )
    if changes.get("kind", x.kind) == "decor" and "model" not in changes.get("props", x.props):
        raise ApiError(422, "DECOR_NEEDS_MODEL", "ของแต่งต้องระบุโมเดล (props.model)")
    for k, v in changes.items():
        setattr(x, k, v)
    audit(
        db,
        "updated",
        "fixtures",
        row_id=x.id,
        user_id=user.id,
        diff=body.model_dump(mode="json", exclude_unset=True, exclude={"version"}),
    )
    _commit(db, x, FixtureOut)
    db.refresh(x)
    return x


def delete_fixture(db: Session, fixture_id: uuid.UUID, version: int, user: User) -> None:
    x = _fixture(db, fixture_id)
    check_version(x, version, FixtureOut)
    audit(db, "deleted", "fixtures", row_id=x.id, user_id=user.id, diff={"kind": x.kind})
    db.delete(x)
    db.commit()
