"""A sample building to try the app with: 2 floors, rooms, walls, a rack with devices, desks with PCs.

Made-up data only. Delete it from the UI when you start drawing your own building.
"""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import audit
from app.models import Asset, AssetEvent, AssetPlacement, AssetType, Building, Fixture, Floor, Rack, Room
from app.services.geometry import point_in_polygon, polygon_area

CODE = "DEMO"
W, D, H = 20.0, 12.0, 2.7
T = 0.1  # wall thickness

ROOMS = [
    ("Server Room", "server", [[0, 0], [5, 0], [5, 4], [0, 4]], "#cde3f0"),
    ("Meeting Room", "meeting", [[15, 0], [20, 0], [20, 5], [15, 5]], "#e2e8f0"),
    ("Open Office", "office", [[5, 0], [15, 0], [15, 12], [5, 12]], "#f1f5f9"),
]

# kind, x, y, w, d, h, props (position = centre, metres)
FIXTURES: list[tuple[str, float, float, float, float, float, dict[str, str]]] = [
    ("wall", W / 2, T / 2, W, T, H, {"side": "north"}),
    ("wall", W / 2, D - T / 2, W, T, H, {"side": "south"}),
    ("wall", T / 2, D / 2, T, D, H, {"side": "west"}),
    ("wall", W - T / 2, D / 2, T, D, H, {"side": "east"}),
    ("partition", 5, 2, 0.08, 4, 2.4, {}),
    ("partition", 2.5, 4, 5, 0.08, 2.4, {}),
    ("partition", 15, 2.5, 0.08, 5, 2.4, {}),
    ("partition", 17.5, 5, 5, 0.08, 2.4, {}),
    ("desk", 8, 6, 1.6, 0.8, 0.75, {}),
    ("desk", 11, 6, 1.6, 0.8, 0.75, {}),
    ("desk", 8, 9, 1.6, 0.8, 0.75, {}),
    ("desk", 11, 9, 1.6, 0.8, 0.75, {}),
]

RACK = "Rack 42U"
# name, type, vendor, placement (floor: centre in metres; rack_u: slot in the rack above)
EQUIPMENT: list[tuple[str, str, str | None, dict[str, Any]]] = [
    (RACK, "rack", None, {"mode": "floor", "x_m": 1.0, "y_m": 2.0, "rotation_deg": 90, "mount": "floor"}),
    ("Core Switch", "switch", "Demo Networks", {"mode": "rack_u", "u_start": 40, "u_height": 1}),
    ("Access Switch", "switch", "Demo Networks", {"mode": "rack_u", "u_start": 38, "u_height": 1}),
    ("File Server", "server", "Demo Systems", {"mode": "rack_u", "u_start": 20, "u_height": 2}),
    ("UPS", "ups", None, {"mode": "rack_u", "u_start": 1, "u_height": 2}),
    ("PC-01", "pc", None, {"mode": "floor", "x_m": 8.0, "y_m": 6.0, "z_m": 0.75, "mount": "desk"}),
    ("PC-02", "pc", None, {"mode": "floor", "x_m": 11.0, "y_m": 6.0, "z_m": 0.75, "mount": "desk"}),
    ("PC-03", "pc", None, {"mode": "floor", "x_m": 8.0, "y_m": 9.0, "z_m": 0.75, "mount": "desk"}),
    ("Printer", "printer", None, {"mode": "floor", "x_m": 14.0, "y_m": 11.0, "mount": "floor"}),
    (
        "Wi-Fi AP",
        "access_point",
        None,
        {"mode": "floor", "x_m": 10.0, "y_m": 7.5, "z_m": 2.62, "mount": "ceiling"},
    ),
    ("CCTV", "cctv", None, {"mode": "floor", "x_m": 14.5, "y_m": 0.5, "z_m": 2.55, "mount": "ceiling"}),
]


def _floor(db: Session, b: Building, level: int) -> Floor:
    f = Floor(building_id=b.id, level=level, name=f"Floor {level}", width_m=W, depth_m=D, height_m=H)
    db.add(f)
    db.flush()
    for kind, x, y, w, d, h, props in FIXTURES:
        db.add(Fixture(floor_id=f.id, kind=kind, x_m=x, y_m=y, w_m=w, d_m=d, h_m=h, props=props))
    return f


def seed_demo(db: Session) -> bool:
    """False when the demo building is already there (never overwrites what users may have edited)."""
    if db.scalar(select(Building.id).where(Building.code == CODE)) is not None:
        return False
    b = Building(code=CODE, name="Demo Building")
    db.add(b)
    db.flush()
    floor = _floor(db, b, 1)
    _floor(db, b, 2)
    rooms = [Room(floor_id=floor.id, name=n, kind=k, polygon=p, color=c, label_th=n) for n, k, p, c in ROOMS]
    db.add_all(rooms)
    db.flush()

    def room_at(x: float, y: float) -> uuid.UUID | None:
        hit = [r for r in rooms if point_in_polygon(x, y, r.polygon)]
        return min(hit, key=lambda r: polygon_area(r.polygon)).id if hit else None

    rack_id: uuid.UUID | None = None
    for name, type_code, vendor, pl in EQUIPMENT:
        t = db.get(AssetType, type_code)
        if t is None:
            raise RuntimeError(f"asset type {type_code!r} missing — run migrations first")
        a = Asset(id=uuid.uuid4(), name=name, type_code=type_code, vendor=vendor, extra={"seed": "demo"})
        db.add(a)
        db.flush()
        if t.is_container:
            db.add(Rack(asset_id=a.id, u_capacity=42))
            rack_id = a.id
        if pl["mode"] == "floor":
            rest = {k: v for k, v in pl.items() if k not in ("z_m", "rotation_deg")}
            p = AssetPlacement(
                asset_id=a.id,
                floor_id=floor.id,
                room_id=room_at(pl["x_m"], pl["y_m"]),
                z_m=pl.get("z_m", 0),
                rotation_deg=pl.get("rotation_deg", 0),
                **rest,
            )
        else:
            p = AssetPlacement(asset_id=a.id, container_id=rack_id, **pl)
        db.add(p)
        db.add(AssetEvent(asset_id=a.id, kind="imported", reason="demo data", after={"name": name}))
    audit(db, "seeded", "buildings", row_id=b.id, diff={"demo": True, "devices": len(EQUIPMENT)})
    db.commit()
    return True
