"""Test fixture: floor 1 of a sample building (rooms, fixtures, equipment).

Fixture/equipment positions are object centres. Equipment uses real sizes from asset_types, placed where
the plan's symbols are (the symbols themselves are not to scale).
"""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import audit
from app.models import Asset, AssetEvent, AssetPlacement, AssetType, Building, Fixture, Floor, Rack, Room
from app.services.geometry import point_in_polygon, polygon_area

W, D, H = 24.3, 12.2, 2.7
T = 0.1  # wall thickness

ROOMS = [
    ("ห้องระบบไฟ", "electrical", [[0, 1.31], [4.47, 1.31], [4.47, 6.99], [0, 6.99]], "#cde3f0"),
    ("ห้องสนับสนุนองค์กร", "office", [[20.1, 0], [24.3, 0], [24.3, 7.44], [20.1, 7.44]], "#e2e8f0"),
]

# kind, x, y, w, d, h, props
FIXTURES: list[tuple[str, float, float, float, float, float, dict[str, str]]] = [
    ("wall", W / 2, T / 2, W, T, H, {"side": "north"}),
    ("wall", W / 2, D - T / 2, W, T, H, {"side": "south"}),
    ("wall", T / 2, D / 2, T, D, H, {"side": "west"}),
    ("wall", W - T / 2, 7.62 / 2, T, 7.62, H, {"side": "east"}),
    ("wall", W - T / 2, (11.43 + D) / 2, T, D - 11.43, H, {"side": "east"}),
    ("opening", W - T / 2, (7.62 + 11.43) / 2, T, 11.43 - 7.62, 2.1, {"label": "ทางเข้า"}),
    ("label", W - 0.9, (7.62 + 11.43) / 2, 1.2, 0.3, 0.3, {"text": "ทางเข้า"}),
    ("partition", 20.1, 5.87 / 2, 0.08, 5.87, 2.4, {}),
    ("partition", (20.2 + W) / 2, 7.44, W - 20.2, 0.08, 2.4, {}),
    ("desk", (7.28 + 16.98) / 2, (1.82 + 3.95) / 2, 16.98 - 7.28, 3.95 - 1.82, 0.75, {"label": "เคาน์เตอร์"}),
]


def seed_floor1(db: Session) -> bool:
    """Create building HQ + floor 1 with rooms and fixtures. Returns False if floor 1 already exists
    (never overwrites a plan that users may have edited)."""
    b = db.scalar(select(Building).where(Building.code == "HQ"))
    if b is None:
        b = Building(code="HQ", name="อาคารทดสอบ")
        db.add(b)
        db.flush()
    if db.scalar(select(Floor).where(Floor.building_id == b.id, Floor.level == 1)):
        return False
    f = Floor(building_id=b.id, level=1, name="ชั้น 1", width_m=W, depth_m=D, height_m=H)
    db.add(f)
    db.flush()
    for name, kind, poly, color in ROOMS:
        db.add(Room(floor_id=f.id, name=name, kind=kind, polygon=poly, color=color, label_th=name))
    for kind, x, y, w, d, h, props in FIXTURES:
        db.add(
            Fixture(
                floor_id=f.id,
                kind=kind,
                x_m=round(x, 3),
                y_m=round(y, 3),
                w_m=round(w, 3),
                d_m=round(d, 3),
                h_m=h,
                props=props,
            )
        )
    audit(db, "seeded", "floors", row_id=f.id, diff={"level": 1, "source": "floor-1.png"})
    db.commit()
    return True


RACK = "ตู้ Rack 9U (ห้องระบบไฟ)"
# name, type, vendor, placement
EQUIPMENT: list[tuple[str, str, str | None, dict[str, Any]]] = [
    (
        "ตู้สาขาโทรศัพท์ Panasonic",
        "pabx",
        "Panasonic",
        {"mode": "floor", "x_m": 0.15, "y_m": 3.80, "z_m": 1.2, "rotation_deg": 270, "mount": "wall"},
    ),
    (RACK, "rack", None, {"mode": "floor", "x_m": 2.40, "y_m": 6.70, "rotation_deg": 180, "mount": "floor"}),
    ("Cisco Switch #1", "switch", "Cisco", {"mode": "rack_u", "u_start": 9, "u_height": 1}),
    ("Cisco Switch #2", "switch", "Cisco", {"mode": "rack_u", "u_start": 8, "u_height": 1}),
    ("UPS (Rack 9U)", "ups", None, {"mode": "rack_u", "u_start": 1, "u_height": 2}),
    ("PC เคาน์เตอร์", "pc", None, {"mode": "floor", "x_m": 12.08, "y_m": 2.93, "z_m": 0.75, "mount": "desk"}),
    (
        "UPS (เคาน์เตอร์)",
        "ups",
        None,
        {"mode": "floor", "x_m": 12.50, "y_m": 2.93, "z_m": 0.75, "mount": "desk"},
    ),
    (
        "เครื่องสแกนหน้า Suprema",
        "face_scanner",
        "Suprema",
        {"mode": "floor", "x_m": 8.16, "y_m": 3.38, "z_m": 0.75, "mount": "desk"},
    ),
    (
        "กล้องวงจรปิด (เคาน์เตอร์)",
        "cctv",
        None,
        {"mode": "floor", "x_m": 6.00, "y_m": 1.17, "z_m": 2.55, "mount": "ceiling"},
    ),
    (
        "Aruba AP #1",
        "access_point",
        "Aruba",
        {"mode": "floor", "x_m": 12.08, "y_m": 8.39, "z_m": 2.62, "mount": "ceiling"},
    ),
    (
        "Aruba AP #2",
        "access_point",
        "Aruba",
        {"mode": "floor", "x_m": 22.25, "y_m": 3.38, "z_m": 2.62, "mount": "ceiling"},
    ),
]


def seed_floor1_assets(db: Session) -> bool:
    """Add the 11 pieces of equipment from the floor 1 plan. Returns False if already seeded or no floor 1."""
    floor = db.scalar(select(Floor).join(Building).where(Building.code == "HQ", Floor.level == 1))
    if floor is None or db.scalar(select(Asset.id).where(Asset.extra["seed"].astext == "floor1").limit(1)):
        return False
    rooms = list(db.scalars(select(Room).where(Room.floor_id == floor.id)))

    def room_at(x: float, y: float) -> uuid.UUID | None:
        hit = [r for r in rooms if point_in_polygon(x, y, r.polygon)]
        return min(hit, key=lambda r: polygon_area(r.polygon)).id if hit else None

    rack_id: uuid.UUID | None = None
    for name, type_code, vendor, pl in EQUIPMENT:
        t = db.get(AssetType, type_code)
        if t is None:
            raise RuntimeError(f"asset type {type_code!r} missing — run migrations first")
        a = Asset(
            id=uuid.uuid4(),
            name=name,
            type_code=type_code,
            vendor=vendor,
            extra={"seed": "floor1"},
            notes="ข้อมูลตั้งต้นจากแบบชั้น 1 — กรุณาเติมรหัสทรัพย์สิน/รุ่น/SN/IP",
        )
        db.add(a)
        db.flush()
        if t.is_container:
            db.add(Rack(asset_id=a.id, u_capacity=9))
            rack_id = a.id
        if pl["mode"] == "floor":
            p = AssetPlacement(
                asset_id=a.id,
                floor_id=floor.id,
                room_id=room_at(pl["x_m"], pl["y_m"]),
                z_m=pl.get("z_m", 0),
                rotation_deg=pl.get("rotation_deg", 0),
                **{k: v for k, v in pl.items() if k not in ("z_m", "rotation_deg")},
            )
        else:
            p = AssetPlacement(asset_id=a.id, container_id=rack_id, **pl)
        db.add(p)
        db.add(
            AssetEvent(
                asset_id=a.id,
                kind="imported",
                reason="ข้อมูลตั้งต้นจาก floor-1.png",
                after={"name": name, "type_code": type_code},
            )
        )
    audit(db, "seeded", "assets", row_id=floor.id, diff={"floor": 1, "count": len(EQUIPMENT)})
    db.commit()
    return True
