"""Where assets are. Devices in a rack store only their slot; their position follows the rack."""

import uuid
from typing import Any

from sqlalchemy import or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit
from app.errors import ApiError
from app.models import Asset, AssetEvent, AssetPlacement, AssetType, Floor, Rack, Room, User
from app.schemas.placement import (
    AssetBrief,
    ContainerPlacementIn,
    FloorPlacementIn,
    PlacementIn,
    PlacementOut,
    RackItem,
    RackOut,
    RackPlacementIn,
    RackSlot,
)
from app.services import sites
from app.services.common import not_found
from app.services.geometry import point_in_polygon, polygon_area

FIELDS = (
    "mode",
    "floor_id",
    "room_id",
    "x_m",
    "y_m",
    "z_m",
    "rotation_deg",
    "mount",
    "container_id",
    "u_start",
    "u_height",
    "local_x_m",
    "local_y_m",
    "local_z_m",
)


def snapshot(p: AssetPlacement | None) -> dict[str, Any]:
    if p is None:
        return {"mode": "unplaced"}
    return {
        k: (str(v) if isinstance(v, uuid.UUID) else v) for k in FIELDS if (v := getattr(p, k)) is not None
    }


def to_out(db: Session, asset_id: uuid.UUID, p: AssetPlacement | None) -> PlacementOut:
    if p is None:
        return PlacementOut(asset_id=asset_id, mode="unplaced", version=0)
    out = PlacementOut.model_validate(p)
    if p.room_id:
        room = db.get(Room, p.room_id)
        out.room_name = room.name if room else None
    return out


def _live_asset(db: Session, asset_id: uuid.UUID) -> Asset:
    a = db.get(Asset, asset_id)
    if a is None:
        raise not_found("อุปกรณ์")
    if a.deleted_at is not None:
        raise ApiError(409, "ASSET_DELETED", "อุปกรณ์นี้ถูกลบแล้ว ต้องกู้คืนก่อนย้าย")
    return a


def _container(db: Session, container_id: uuid.UUID, asset: Asset) -> tuple[Asset, Rack]:
    if container_id == asset.id:
        raise ApiError(422, "CONTAINER_NESTING", "ใส่อุปกรณ์ไว้ในตัวเองไม่ได้")
    c = db.get(Asset, container_id)
    rack = db.get(Rack, container_id) if c else None
    if c is None or c.deleted_at is not None or rack is None:
        raise ApiError(422, "NOT_A_CONTAINER", "ปลายทางไม่ใช่ตู้ Rack หรือตู้ที่ใส่อุปกรณ์ได้")
    if asset.type.is_container:
        raise ApiError(422, "CONTAINER_NESTING", "ไม่สามารถใส่ตู้ซ้อนไว้ในตู้อื่นได้")
    sites.same_site(asset.site_id, c.site_id)
    return c, rack


def _detect_room(db: Session, floor: Floor, x: float, y: float) -> uuid.UUID | None:
    rooms = [
        r
        for r in db.scalars(select(Room).where(Room.floor_id == floor.id))
        if point_in_polygon(x, y, r.polygon)
    ]
    return min(rooms, key=lambda r: polygon_area(r.polygon)).id if rooms else None  # innermost room wins


def slots(db: Session, rack_id: uuid.UUID) -> list[tuple[AssetPlacement, Asset]]:
    rows = db.execute(
        select(AssetPlacement, Asset)
        .join(Asset, Asset.id == AssetPlacement.asset_id)
        .where(AssetPlacement.container_id == rack_id, AssetPlacement.mode == "rack_u")
        .order_by(AssetPlacement.u_start.desc())
    ).all()
    return [(p, a) for p, a in rows]


def _u(lo: int, hi: int) -> str:
    return f"U{lo}" if lo == hi else f"U{lo}–U{hi}"


def _apply(db: Session, asset: Asset, p: AssetPlacement, body: PlacementIn) -> None:
    for k in FIELDS:
        setattr(p, k, None)
    p.mode = body.mode
    if isinstance(body, FloorPlacementIn):
        floor = db.get(Floor, body.floor_id)
        if floor is None:
            raise not_found("ชั้น")
        if not (0 <= body.x_m <= floor.width_m and 0 <= body.y_m <= floor.depth_m):
            raise ApiError(422, "OUT_OF_BOUNDS", f"ตำแหน่งต้องอยู่ในพื้นที่ชั้น ({floor.width_m} × {floor.depth_m} m)")
        if body.z_m > floor.height_m:
            raise ApiError(422, "ABOVE_CEILING", f"ความสูงต้องไม่เกินความสูงชั้น ({floor.height_m} m)")
        sites.same_site(asset.site_id, sites.floor_site(db, floor.id))
        if body.room_id is not None:
            room = db.get(Room, body.room_id)
            if room is None or room.floor_id != floor.id:
                raise ApiError(422, "ROOM_NOT_ON_FLOOR", "ห้องที่เลือกไม่ได้อยู่บนชั้นนี้")
        p.floor_id, p.x_m, p.y_m, p.z_m = floor.id, body.x_m, body.y_m, body.z_m
        p.rotation_deg, p.mount = body.rotation_deg, body.mount
        p.room_id = body.room_id or _detect_room(db, floor, body.x_m, body.y_m)
    elif isinstance(body, RackPlacementIn):
        _, rack = _container(db, body.container_id, asset)
        if rack.u_capacity is None:
            raise ApiError(422, "RACK_HAS_NO_U", "ตู้นี้ไม่แบ่งช่อง U — ให้วางแบบ 'ในตู้' แทน")
        if not asset.type.rack_mountable:
            raise ApiError(
                422, "NOT_RACK_MOUNTABLE", f"{asset.type.name_th} ติดตั้งในช่อง U ไม่ได้ — ให้วางแบบ 'ในตู้'"
            )
        h = body.u_height or asset.type.default_u_height or 1
        lo, hi = body.u_start, body.u_start + h - 1
        if hi > rack.u_capacity:
            raise ApiError(422, "U_OUT_OF_RANGE", f"{_u(lo, hi)} เกินความจุตู้ ({rack.u_capacity} U)")
        for other, oa in slots(db, rack.asset_id):
            if (
                oa.id != asset.id
                and other.u_start is not None
                and other.u_height is not None
                and other.u_start <= hi
                and lo <= other.u_start + other.u_height - 1
            ):
                raise ApiError(
                    409,
                    "U_SLOT_OCCUPIED",
                    f"ช่อง {_u(other.u_start, other.u_start + other.u_height - 1)} มี {oa.name} อยู่แล้ว",
                    {"occupant_id": str(oa.id)},
                )
        p.container_id, p.u_start, p.u_height = rack.asset_id, lo, h
    elif isinstance(body, ContainerPlacementIn):
        _, rack = _container(db, body.container_id, asset)
        p.container_id = rack.asset_id
        p.local_x_m, p.local_y_m, p.local_z_m = body.local_x_m, body.local_y_m, body.local_z_m


def get_placement(db: Session, asset_id: uuid.UUID) -> PlacementOut:
    if db.get(Asset, asset_id) is None:
        raise not_found("อุปกรณ์")
    return to_out(db, asset_id, db.get(AssetPlacement, asset_id))


def move(db: Session, asset_id: uuid.UUID, body: PlacementIn, user: User | None) -> PlacementOut:
    asset = _live_asset(db, asset_id)
    if asset.type.is_container and body.mode in ("rack_u", "container"):
        raise ApiError(422, "CONTAINER_NESTING", "ไม่สามารถใส่ตู้ซ้อนไว้ในตู้อื่นได้")
    p = db.get(AssetPlacement, asset_id)
    current = p.version if p else 0
    if body.version != current:
        raise ApiError(
            409,
            "VERSION_CONFLICT",
            "มีผู้อื่นย้ายอุปกรณ์นี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่",
            {"current": to_out(db, asset_id, p).model_dump(mode="json")},
        )
    before = snapshot(p)
    is_new = p is None
    if p is None:
        p = AssetPlacement(asset_id=asset_id, mode=body.mode)
    with db.no_autoflush:  # validation queries must not flush a half-filled row
        _apply(db, asset, p, body)
    if is_new:
        db.add(p)
    after = snapshot(p)
    if before != after:
        db.add(
            AssetEvent(
                asset_id=asset_id, kind="moved", user_id=user.id if user else None, before=before, after=after
            )
        )
        audit(
            db,
            "moved",
            "assets",
            row_id=asset_id,
            user_id=user.id if user else None,
            diff={"before": before, "after": after},
        )
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        if "asset_placements_no_u_overlap" in str(e.orig):
            raise ApiError(409, "U_SLOT_OCCUPIED", "ช่อง U นี้เพิ่งถูกใช้ไป กรุณาโหลดข้อมูลตู้ใหม่") from None
        raise
    except StaleDataError:
        db.rollback()
        raise ApiError(409, "VERSION_CONFLICT", "มีผู้อื่นย้ายอุปกรณ์นี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่") from None
    return to_out(db, asset_id, db.get(AssetPlacement, asset_id))


def unplace_for_delete(db: Session, asset: Asset) -> dict[str, Any] | None:
    """Called inside asset soft-delete: frees its spot. Refuses for racks that still hold things."""
    if db.scalar(select(AssetPlacement.asset_id).where(AssetPlacement.container_id == asset.id).limit(1)):
        raise ApiError(409, "CONTAINER_NOT_EMPTY", "ตู้นี้ยังมีอุปกรณ์อยู่ ต้องย้ายอุปกรณ์ออกก่อนลบ")
    p = db.get(AssetPlacement, asset.id)
    if p is None or p.mode == "unplaced":
        return None
    before = snapshot(p)
    for k in FIELDS:
        setattr(p, k, None)
    p.mode = "unplaced"
    return before


# ---- racks ----


def rack_view(db: Session, rack_id: uuid.UUID) -> RackOut:
    rack = db.get(Rack, rack_id)
    a = db.get(Asset, rack_id)
    if rack is None or a is None:
        raise not_found("ตู้ Rack")
    s = slots(db, rack_id)
    free: list[tuple[int, int]] = []
    if rack.u_capacity:
        used = {u for p, _ in s if p.u_start and p.u_height for u in range(p.u_start, p.u_start + p.u_height)}
        u, run_hi = rack.u_capacity, None
        while u >= 0:
            empty = u >= 1 and u not in used
            if empty and run_hi is None:
                run_hi = u
            if not empty and run_hi is not None:
                free.append((u + 1, run_hi))
                run_hi = None
            u -= 1
    contents = db.execute(
        select(Asset.id, Asset.name, Asset.type_code)
        .join(AssetPlacement, AssetPlacement.asset_id == Asset.id)
        .where(AssetPlacement.container_id == rack_id, AssetPlacement.mode == "container")
        .order_by(Asset.name)
    ).all()
    return RackOut(
        asset=AssetBrief.model_validate(a),
        u_capacity=rack.u_capacity,
        title=rack.title,
        subtitle=rack.subtitle,
        used_u=sum(p.u_height or 0 for p, _ in s),
        slots=[
            RackSlot(
                asset_id=x.id,
                name=x.name,
                type_code=x.type_code,
                u_start=p.u_start or 0,
                u_height=p.u_height or 0,
            )
            for p, x in s
        ],
        free=free,
        contents=[RackItem(asset_id=i, name=n, type_code=t) for i, n, t in contents],
    )


def swap(
    db: Session,
    rack_id: uuid.UUID,
    a_id: uuid.UUID,
    a_version: int,
    b_id: uuid.UUID,
    b_version: int,
    user: User,
) -> RackOut:
    """Swap two devices in a rack in one transaction. The pair keeps its combined span:
    the upper device drops to the lower one's start, the lower one rises to end where the upper ended."""
    if db.get(Rack, rack_id) is None:
        raise not_found("ตู้ Rack")
    pa, pb = db.get(AssetPlacement, a_id), db.get(AssetPlacement, b_id)

    def in_rack(p: AssetPlacement | None) -> AssetPlacement:
        if p is None or p.mode != "rack_u" or p.container_id != rack_id or not p.u_start or not p.u_height:
            raise ApiError(422, "NOT_IN_RACK", "ต้องเลือกอุปกรณ์ 2 ชิ้นที่อยู่ในช่อง U ของตู้นี้")
        return p

    pa, pb = in_rack(pa), in_rack(pb)
    for p, v in ((pa, a_version), (pb, b_version)):
        if p.version != v:
            raise ApiError(
                409,
                "VERSION_CONFLICT",
                "มีผู้อื่นย้ายอุปกรณ์ในตู้นี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่",
                {"current": rack_view(db, rack_id).model_dump(mode="json")},
            )
    top, bottom = (pa, pb) if (pa.u_start or 0) > (pb.u_start or 0) else (pb, pa)
    before = {p.asset_id: snapshot(p) for p in (top, bottom)}
    t_start, t_h, b_start, b_h = (
        top.u_start or 0,
        top.u_height or 0,
        bottom.u_start or 0,
        bottom.u_height or 0,
    )
    new_top, new_bottom = b_start, t_start + t_h - 1 - b_h + 1
    db.execute(text("SET CONSTRAINTS asset_placements_no_u_overlap DEFERRED"))
    top.u_start, bottom.u_start = new_top, new_bottom
    for p in (top, bottom):
        db.add(
            AssetEvent(
                asset_id=p.asset_id,
                kind="moved",
                user_id=user.id,
                before=before[p.asset_id],
                after=snapshot(p),
                reason="สลับตำแหน่งในตู้",
            )
        )
        audit(
            db,
            "moved",
            "assets",
            row_id=p.asset_id,
            user_id=user.id,
            diff={"before": before[p.asset_id], "after": snapshot(p)},
        )
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        if "asset_placements_no_u_overlap" in str(e.orig):
            raise ApiError(409, "U_SLOT_OCCUPIED", "สลับไม่ได้ ตำแหน่งใหม่จะทับอุปกรณ์อื่นในตู้") from None
        raise
    except StaleDataError:
        db.rollback()
        raise ApiError(409, "VERSION_CONFLICT", "มีผู้อื่นย้ายอุปกรณ์ในตู้นี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่") from None
    return rack_view(db, rack_id)


def set_capacity(db: Session, rack_id: uuid.UUID, u_capacity: int | None, user: User) -> RackOut:
    rack = db.get(Rack, rack_id)
    if rack is None:
        raise not_found("ตู้ Rack")
    s = slots(db, rack_id)
    top = max((p.u_start + p.u_height - 1 for p, _ in s if p.u_start and p.u_height), default=0)
    if top and (u_capacity is None or u_capacity < top):
        raise ApiError(409, "U_IN_USE", f"ความจุต้องไม่น้อยกว่า {top} U เพราะมีอุปกรณ์ใช้อยู่ถึง U{top}")
    before, rack.u_capacity = rack.u_capacity, u_capacity
    db.add(
        AssetEvent(
            asset_id=rack_id,
            kind="updated",
            user_id=user.id,
            before={"u_capacity": before},
            after={"u_capacity": u_capacity},
        )
    )
    audit(db, "updated", "racks", row_id=rack_id, user_id=user.id, diff={"u_capacity": [before, u_capacity]})
    db.commit()
    return rack_view(db, rack_id)


def set_label(
    db: Session, rack_id: uuid.UUID, title: str | None, subtitle: str | None, user: User
) -> RackOut:
    """The two-line label above a rack."""
    rack = db.get(Rack, rack_id)
    if rack is None:
        raise not_found("ตู้")
    _live_asset(db, rack_id)
    before = {"title": rack.title, "subtitle": rack.subtitle}
    rack.title, rack.subtitle = title, subtitle
    audit(
        db,
        "rack_label",
        "racks",
        row_id=rack_id,
        user_id=user.id,
        diff={"before": before, "after": {"title": title, "subtitle": subtitle}},
    )
    db.commit()
    return rack_view(db, rack_id)


def ensure_rack_row(db: Session, asset: Asset, t: AssetType, u_capacity: int | None) -> None:
    if t.is_container and db.get(Rack, asset.id) is None:
        db.add(
            Rack(
                asset_id=asset.id,
                u_capacity=u_capacity if u_capacity is not None else (42 if t.code == "rack" else None),
            )
        )


def floor_assets(db: Session, floor_id: uuid.UUID) -> list[tuple[Asset, AssetPlacement]]:
    on_floor = select(AssetPlacement.asset_id).where(AssetPlacement.floor_id == floor_id)
    rows = (
        db.execute(
            select(Asset, AssetPlacement)
            .join(AssetPlacement, AssetPlacement.asset_id == Asset.id)
            .where(
                Asset.deleted_at.is_(None),
                or_(AssetPlacement.floor_id == floor_id, AssetPlacement.container_id.in_(on_floor)),
            )
            .order_by(Asset.name)
        )
        .unique()
        .all()
    )
    return [(a, p) for a, p in rows]
