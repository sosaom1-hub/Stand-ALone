"""Test fixture: a server room with racks on floor 2 (SPEC §18.4, `server-room-join`).

The tables below follow the HTML line by line (RCFG, DEV, SEED, LOC, FREE, UA0, DEFLB). Only what describes
the equipment comes across — never its made-up IPs, CPU/RAM/temperature figures or alert states.

Where things stand is no longer the HTML's (user, 2026-11-17: the copied layout "looked odd" — racks of
different depths with ragged fronts and uneven gaps, the CDU outside the room). LAYOUT below places them as a
server room is laid out: one row of racks with the fronts in line facing the door (cold aisle ≥ 0.9 m in
front, service aisle ≥ 0.5 m behind, 0.1 m between cabinets), the wall A/Cs over that aisle blowing at the
fronts, the CDU, MDB and NOVEC along the east wall, the dehumidifier in the corner away from the door swing.

HTML → plan (still used to recognise a placement the earlier seed made): the room is x −2.4…2.4,
z −1.35…1.35, so plan_x = 8.31 + (x + 2.4) and plan_y = z + 1.35; z_m = y − h/2; a three.js rotation of r
radians is −r degrees in the app.
"""

import math
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import audit
from app.models import Asset, AssetEvent, AssetPlacement, AssetType, Fixture, Floor, Rack, Room
from app.services.geometry import point_in_polygon, polygon_area
from tests.seeds.floor2 import (
    ENTRANCE_SIGN,
    SERVER_WALLS,
    SIGN_TEXT,
    X_DINE,
    X_HR,
    X_SERVER,
    Y_SERVER,
    Y_WALK,
    Fx,
    rect,
)

SEED = "server-room"
SOURCE = "server-room-fixture"
REASON = "นำเข้าจากต้นแบบห้อง Server"

SERVER = rect(X_DINE, 0, X_SERVER, Y_SERVER)
MEETING = [
    [X_DINE, Y_SERVER],
    [X_SERVER, Y_SERVER],
    [X_SERVER, 0],
    [X_HR, 0],
    [X_HR, Y_WALK],
    [X_DINE, Y_WALK],
]
# floor 2 as first seeded from the drawing (before the user chose the HTML size, 2026-11-13)
OLD_SERVER = [[8.31, 0.0], [14.43, 0.0], [14.43, 2.21], [8.31, 2.21]]
OLD_MEETING = [[8.31, 2.21], [18.27, 2.21], [18.27, 7.28], [8.31, 7.28]]


def plan_xy(x: float, z: float) -> tuple[float, float]:
    return round(X_DINE + x + 2.4, 3), round(z + 1.35, 3)


def deg(rad: float) -> float:
    return round(-math.degrees(rad), 2) % 360


# html id, name, type, U capacity (None = no U), title, subtitle   (RCFG + DEFLB)
RACKS = [
    ("R1", "Main Server Rack", "rack", 42, "Main Server Rack", "ตู้ Rack เซิร์ฟเวอร์หลัก"),
    ("R2", "Network Rack", "rack", 15, "Network Rack", "ตู้ Rack เครือข่ายและไฟเบอร์"),
    ("M1", "Mini Rack 1", "mini_rack", None, "Mini Rack 1", "ตู้ย่อยชุด Network"),
    ("M2", "Mini Rack 2", "mini_rack", None, "Mini Rack 2", "ตู้ย่อยชุด Server หลัก"),
]
# where the HTML had the racks: (x, z) — only to recognise what the earlier seed placed   (RCFG)
HTML_RACKS = {"R1": (0.27, -0.18), "R2": (1.02, -0.13), "M1": (1.77, -0.13), "M2": (-0.37, -0.13)}

# the room inside its walls (partitions 0.08 m on the room edges, glass wall 0.06 m at y 0.14)
INSIDE = (X_DINE + 0.04, 0.17, X_SERVER - 0.04, Y_SERVER - 0.04)  # x0, y0, x1, y1
RACK_FRONT_Y = 1.65  # every cabinet's front on this line, facing the door (+y): cold aisle 1.01 m
RACK_GAP = 0.1
# footprint the 3D/2D draws for each cabinet: (w, d) — a rack of ≥ 24 U is 0.9 m deep
RACK_SIZE = {"M2": (0.5, 0.5), "R1": (0.6, 0.9), "R2": (0.6, 0.6), "M1": (0.5, 0.5)}
RACK_ORDER = ("M2", "R1", "R2", "M1")  # server pair on the left, network pair on the right


def _rack_row() -> dict[str, tuple[float, float, float, float]]:
    """the cabinets side by side, centred in the room, fronts in line"""
    width = sum(RACK_SIZE[k][0] for k in RACK_ORDER) + RACK_GAP * (len(RACK_ORDER) - 1)
    x = (X_DINE + X_SERVER) / 2 - width / 2
    row = {}
    for k in RACK_ORDER:
        w, d = RACK_SIZE[k]
        row[k] = (round(x + w / 2, 3), round(RACK_FRONT_Y - d / 2, 3), 0.0, 0.0)
        x += w + RACK_GAP
    return row


# html id → (x_m, y_m, z_m, rotation_deg) on floor 2: centre of the footprint, base height
LAYOUT: dict[str, tuple[float, float, float, float]] = {
    **_rack_row(),
    # wall A/Cs high on the door wall, over the cold aisle, blowing at the rack fronts (rotated to face −y)
    "fcu-1": (10.16, 2.56, 1.95, 180.0),
    "fcu-2": (11.26, 2.56, 1.95, 180.0),
    # east side: CDU in the back corner, MDB on the wall beside the row, NOVEC by the front corner
    "cdu": (12.68, 0.53, 0.0, 0.0),
    "mdb": (13.0, 1.55, 0.95, 90.0),
    "novec": (12.85, 2.4, 0.0, 0.0),
    # dehumidifier in the back-west corner, clear of the door's swing
    "dehu": (8.57, 0.4, 0.0, 0.0),
    # finger scanner on the outside of the door wall, right of the door (belongs to the room)
    "door": (9.46, 2.8, 1.09, 0.0),
}

# html id, name, type, rack, u_start, u_height, vendor, model, asset code, serial, notes   (DEV + SEED)
# notes keep what the HTML says about the device's job or slot, not its simulated state
DEVICES: list[tuple[str, str, str, str, int, int, str | None, str, str | None, str | None, str | None]] = [
    (
        "fgt",
        "Firewall FortiGate 100F",
        "firewall",
        "R1",
        40,
        1,
        "Fortinet",
        "FortiGate 100F",
        "EQ2311-10-0001",
        "FG100FT21939806",
        "ไฟร์วอลล์หลัก",
    ),  # noqa: E501
    (
        "cisco",
        "Cisco CBS350 Managed 48-port",
        "switch",
        "R1",
        38,
        1,
        "Cisco",
        "CBS350-48",
        "EQ2311-10-0002",
        "PSZ2712215X",
        "สวิตช์หลักของ Rack",
    ),  # noqa: E501
    (
        "srv-1",
        "Dell EMC Rack Server #1",
        "server",
        "R1",
        34,
        2,
        "Dell EMC",
        "PowerEdge (rack)",
        None,
        None,
        "Application Server",
    ),  # noqa: E501
    (
        "srv-2",
        "Dell EMC Rack Server #2",
        "server",
        "R1",
        31,
        2,
        "Dell EMC",
        "PowerEdge (rack)",
        None,
        None,
        None,
    ),
    (
        "nas",
        "Synology RS820RP+ (NAS)",
        "storage",
        "R1",
        27,
        3,
        "Synology",
        "RS820RP+ · HDD Seagate IronWolf 4TB",
        "IT2304-52-0006",
        "2240RWR14QGCC",
        None,
    ),  # noqa: E501
    ("srv-3", "Dell EMC Server", "server", "R1", 22, 4, "Dell EMC", "PowerEdge", None, None, None),
    ("ups-1", "UPS APC (Rack) #1", "ups", "R1", 5, 2, "APC", "Smart-UPS (rack)", None, None, None),
    ("ups-2", "UPS APC (Rack) #2", "ups", "R1", 3, 2, "APC", "Smart-UPS (rack)", None, None, None),
    ("ups-3", "UPS APC (Rack) #3", "ups", "R1", 1, 2, "APC", "Smart-UPS (rack)", None, None, None),
    (
        "fib-ais",
        "Fiber (AIS)",
        "fiber",
        "R2",
        14,
        2,
        None,
        "Fiber Box (AIS)",
        None,
        None,
        "ช่อง R1 · อุปกรณ์พาสซีฟ",
    ),  # noqa: E501
    ("rt-ais", "Router (AIS)", "router", "R2", 13, 1, None, "Router (AIS)", None, None, "ช่อง R2"),
    (
        "rt-corp",
        "Router Internet Corporate (AIS)",
        "router",
        "R2",
        12,
        1,
        None,
        "Router Internet Corporate (AIS)",
        None,
        None,
        "ช่อง R3",
    ),  # noqa: E501
    (
        "rt-pl",
        "Router Private Link",
        "router",
        "R2",
        11,
        1,
        None,
        "Router Private Link",
        None,
        None,
        "ช่อง R4",
    ),
    (
        "fdb",
        "Fiber (Distribution)",
        "fiber",
        "R2",
        9,
        2,
        None,
        "Fiber Distribution Box",
        None,
        None,
        "ช่อง R5 · อุปกรณ์พาสซีฟ",
    ),  # noqa: E501
    (
        "rt-true",
        "Router True",
        "router",
        "R2",
        8,
        1,
        None,
        "Router (ผู้ให้บริการ True)",
        None,
        None,
        "ช่อง R6 · เชื่อมต่อ WAN",
    ),  # noqa: E501
    (
        "dell-m1",
        "Dell EMC (แรคจิ๋ว 1)",
        "server",
        "M1",
        0,
        0,
        "Dell EMC",
        "PowerEdge (tower)",
        None,
        None,
        None,
    ),
    (
        "dell-m2",
        "Dell EMC (แรคจิ๋ว 2)",
        "server",
        "M2",
        0,
        0,
        "Dell EMC",
        "PowerEdge (tower)",
        None,
        None,
        None,
    ),
    ("ups-m2", "UPS APC (แรคจิ๋ว 2)", "ups", "M2", 0, 0, "APC", "Smart-UPS", None, None, None),
    ("fcu-1", "FCU-1 แอร์ติดผนัง", "aircon", "F", 0, 0, None, "Wall type A/C", None, None, None),
    ("fcu-2", "FCU-2 แอร์ติดผนัง", "aircon", "F", 0, 0, None, "Wall type A/C", None, None, None),
    ("cdu", "CDU 1-2", "cdu", "F", 0, 0, None, "Condensing Unit", None, None, None),
    (
        "dehu",
        "เครื่องทำความชื้น",
        "dehumidifier",
        "F",
        0,
        0,
        None,
        "Dehumidifier",
        None,
        None,
        "ตั้งความชื้นเป้าหมาย 50 เปอร์เซ็นต์",
    ),
    (
        "mdb",
        "MDB (ตู้เมนไฟฟ้า)",
        "electrical_panel",
        "F",
        0,
        0,
        None,
        "Main Distribution Board",
        None,
        None,
        None,
    ),
    ("novec", "NOVEC 1230", "fire_suppression", "F", 0, 0, None, "ถังดับเพลิงแก๊ส", None, None, None),
    ("door", "Finger Scan (ประตู)", "door_access", "F", 0, 0, None, "Access Terminal", None, None, None),
]

# in a mini rack: html id → (x, y, z) centre, (w, h, d)   (LOC)
LOC = {
    "dell-m2": ((-0.12, 0.27, 0.02), (0.22, 0.42, 0.42)),
    "ups-m2": ((0.14, 0.21, 0.05), (0.2, 0.3, 0.3)),
    "dell-m1": ((0.0, 0.27, 0.02), (0.22, 0.42, 0.42)),
}

# outside a rack in the HTML: html id → (x, y, z) centre, (w, h, d), rotation (rad)   (FREE)
# only to recognise what the earlier seed placed — LAYOUT says where they go now
FREE = {
    "dehu": ((-2.14, 0.3, -0.06), (0.37, 0.6, 0.3), 0.0),
    "fcu-1": ((-0.51, 2.1, 1.22), (0.9, 0.3, 0.2), math.pi),
    "fcu-2": ((1.11, 2.1, 1.22), (0.9, 0.3, 0.2), math.pi),
    "cdu": ((2.85, 0.9, -1.0), (0.7, 1.8, 0.7), 0.0),
    "mdb": ((2.31, 1.4, -0.75), (0.6, 0.9, 0.14), -math.pi / 2),
    "novec": ((2.1, 0.35, 1.1), (0.26, 0.7, 0.26), 0.0),
    "door": ((-1.25, 1.2, 1.45), (0.12, 0.22, 0.05), 0.0),
}

# in the register but not tied to a device in the HTML: IT places them by hand (never guessed)   (UA0)
UNBOUND: list[tuple[str, str, str, str | None, str | None, str | None, str | None, str | None]] = [
    ("ua-1", "Dell PowerEdge T50", "server", "IT2207-51-0010", "Dell EMC", "PowerEdge T50", "933R9N3", None),
    (
        "ua-2",
        "OS Windows 10 Pro for Server T150-3",
        "other",
        "SV2304-01-0004",
        None,
        None,
        None,
        "Windows 10 Pro (Server T150-3)",
    ),  # noqa: E501
    ("ua-3", "งานตกแต่งและติดตั้งห้องไฟฟ้าและอุปกรณ์ห้อง Server", "other", "FF2309-02-0001", None, None, None, None),
]
FOLLOWUP = {
    "ua-1": "ผูกเอง: Dell EMC ในแรคจิ๋ว 1 หรือ 2 คือเครื่องนี้หรือไม่ (ต้นแบบไม่ได้ระบุ)",
    "ua-2": "ผูกเอง: OS นี้ติดตั้งบนเครื่องไหนในห้อง Server",
    "ua-3": "ผูกเอง: งานตกแต่งห้อง — ตัดสินใจว่าจะวางบนผังหรือเก็บเป็นทรัพย์สินอย่างเดียว",
}


def _html_spot(key: str) -> tuple[float, float, float, float]:
    """where the earlier seed (HTML positions) put a floor item: (x_m, y_m, z_m, rotation_deg)"""
    if key in HTML_RACKS:
        return (*plan_xy(*HTML_RACKS[key]), 0.0, 0.0)
    (x, y, z), (_, h, _), rot = FREE[key]
    return (*plan_xy(x, z), round(y - h / 2, 3), deg(rot))


def _floor2(db: Session) -> Floor | None:
    return db.scalar(select(Floor).where(Floor.level == 2))


def _same(a: list[list[float]], b: list[list[float]]) -> bool:
    return len(a) == len(b) and all(
        abs(p[0] - q[0]) < 0.005 and abs(p[1] - q[1]) < 0.005 for p, q in zip(a, b, strict=True)
    )


def _reshape(db: Session, floor: Floor) -> int:
    """Floor 2 seeded before the resize: move the two rooms to the HTML size — only if nobody changed them."""
    rooms = {r.name: r for r in db.scalars(select(Room).where(Room.floor_id == floor.id))}
    n = 0
    for name, old, new in (("ห้อง Server", OLD_SERVER, SERVER), ("ห้องประชุม", OLD_MEETING, MEETING)):
        r = rooms.get(name)
        if r is not None and _same(r.polygon, old):
            r.polygon = new
            n += 1
    if n:
        db.flush()
    return n


# the server room's walls on a floor 2 seeded from the drawing: a partition along y 2.21 and one at x 14.43
OLD_WALLS: list[tuple[str, float, float, float, float]] = [  # kind, x, y, w, d
    ("partition", 11.37, 2.21, 6.12, 0.08),
    ("partition", 14.43, 1.105, 0.08, 2.21),
]


def _at(f: Fixture, kind: str, x: float, y: float, w: float, d: float) -> bool:
    return f.kind == kind and all(
        abs(float(a) - b) < 0.005 for a, b in ((f.x_m, x), (f.y_m, y), (f.w_m, w), (f.d_m, d))
    )


def _walls(db: Session, floor: Floor) -> int:
    """Floor 2 seeded before the resize kept the drawing's walls, which cut through the 4.8 × 2.7 m room.
    Swap them for the room's walls, door and glass wall — only while both old walls are as seeded."""
    fixtures = list(db.scalars(select(Fixture).where(Fixture.floor_id == floor.id)))
    old = [next((f for f in fixtures if _at(f, *w)), None) for w in OLD_WALLS]
    if any(f is None for f in old):
        return 0
    for f in old:
        db.delete(f)
    new: list[Fx] = [
        w for w in SERVER_WALLS if not any(_at(f, w[0], w[1], w[2], w[3], w[4]) for f in fixtures)
    ]
    for kind, x_m, y_m, w, d, h, props in new:
        db.add(
            Fixture(floor_id=floor.id, kind=kind, x_m=x_m, y_m=y_m, w_m=w, d_m=d, h_m=h, props=dict(props))
        )
    db.flush()
    return len(new)


def _relayout(db: Session, server_id: uuid.UUID | None) -> int:
    """Move what the earlier seed placed at the HTML's spots to LAYOUT — never what someone moved since."""
    q = select(Asset, AssetPlacement).join(AssetPlacement, AssetPlacement.asset_id == Asset.id)
    n = 0
    for a, p in db.execute(q.where(Asset.extra["seed"].astext == SEED, AssetPlacement.mode == "floor")).all():
        key = a.extra.get("html_id")
        if key not in LAYOUT:
            continue
        x, y, z, rot = _html_spot(key)
        if not (
            abs(float(p.x_m or 0) - x) < 0.005
            and abs(float(p.y_m or 0) - y) < 0.005
            and abs(float(p.rotation_deg or 0) - rot) < 0.05
        ):
            continue
        if (x, y, z, rot) == LAYOUT[key]:
            continue  # already where it belongs (the finger scanner did not move)
        p.x_m, p.y_m, p.z_m, p.rotation_deg = LAYOUT[key]
        p.room_id = server_id
        n += 1
    if n:
        db.flush()
    return n


def _sign(db: Session, floor: Floor) -> int:
    """The entrance sign over the door, for a floor 2 seeded before it existed. Never a second one."""
    for x in db.scalars(select(Fixture).where(Fixture.floor_id == floor.id, Fixture.kind == "label")):
        if x.props.get("text") == SIGN_TEXT:
            return 0
    kind, x_m, y_m, w, d, h, props = ENTRANCE_SIGN
    db.add(Fixture(floor_id=floor.id, kind=kind, x_m=x_m, y_m=y_m, w_m=w, d_m=d, h_m=h, props=dict(props)))
    return 1


def _existing(db: Session) -> set[str]:
    q = select(Asset.extra["html_id"].astext).where(Asset.extra["seed"].astext == SEED)
    return {x for x in db.scalars(q) if x}


def seed_server_room(db: Session) -> dict[str, int] | None:
    """Move the server room in. Idempotent: each HTML item is made once (keyed by its HTML id).
    Returns what was added, or None when floor 2 does not exist yet."""
    floor = _floor2(db)
    if floor is None:
        return None
    done = {
        "racks": 0,
        "devices": 0,
        "unbound": 0,
        "reshaped": _reshape(db, floor),
        "signs": _sign(db, floor),
        "walls": _walls(db, floor),
        "moved": 0,
    }
    have = _existing(db)
    rooms = list(db.scalars(select(Room).where(Room.floor_id == floor.id)))
    codes = {c for c in db.scalars(select(Asset.asset_code).where(Asset.deleted_at.is_(None))) if c}
    types = {t.code: t for t in db.scalars(select(AssetType))}

    server_id = next((r.id for r in rooms if r.kind == "server"), None)
    done["moved"] = _relayout(db, server_id)

    def room_at(x: float, y: float) -> uuid.UUID | None:
        hit = [r for r in rooms if point_in_polygon(x, y, r.polygon)]
        return min(hit, key=lambda r: polygon_area(r.polygon)).id if hit else None

    def add(key: str, name: str, type_code: str, **fields: Any) -> Asset:
        if type_code not in types:
            raise RuntimeError(f"asset type {type_code!r} missing — run migrations first")
        extra: dict[str, Any] = {"seed": SEED, "html_id": key, "source": SOURCE}
        code = fields.pop("asset_code", None)
        if code and code in codes:  # already in the register (e.g. imported): keep it aside, never two owners
            extra["shared_asset_code"] = code
        elif code:
            fields["asset_code"] = code
            codes.add(code)
        extra.update(fields.pop("extra", {}))
        a = Asset(id=uuid.uuid4(), name=name, type_code=type_code, extra=extra, **fields)
        db.add(a)
        db.flush()
        db.add(
            AssetEvent(asset_id=a.id, kind="imported", reason=REASON, after={"name": name, "html_id": key})
        )
        return a

    rack_ids: dict[str, uuid.UUID] = {
        a.extra["html_id"]: a.id
        for a in db.scalars(
            select(Asset).where(Asset.extra["seed"].astext == SEED, Asset.type.has(is_container=True))
        )
    }
    for key, name, type_code, u, title, subtitle in RACKS:
        if key in have:
            continue
        a = add(key, name, type_code)
        db.add(Rack(asset_id=a.id, u_capacity=u, title=title, subtitle=subtitle))
        px, py, _, rot = LAYOUT[key]
        db.add(
            AssetPlacement(
                asset_id=a.id,
                mode="floor",
                floor_id=floor.id,
                room_id=room_at(px, py),
                x_m=px,
                y_m=py,
                z_m=0,
                rotation_deg=rot,  # 0: the model's front is +y, towards the door
                mount="floor",
            )
        )
        rack_ids[key] = a.id
        done["racks"] += 1

    for key, name, type_code, rack, u_start, u_height, vendor, model, code, sn, notes in DEVICES:
        if key in have:
            continue
        a = add(key, name, type_code, vendor=vendor, model=model, asset_code=code, serial_no=sn, notes=notes)
        if rack in ("R1", "R2"):
            p = AssetPlacement(
                asset_id=a.id, mode="rack_u", container_id=rack_ids[rack], u_start=u_start, u_height=u_height
            )
        elif rack in ("M1", "M2"):
            (x, y, z), (_, h, _) = LOC[key]
            p = AssetPlacement(
                asset_id=a.id,
                mode="container",
                container_id=rack_ids[rack],
                local_x_m=x,
                local_y_m=z,
                local_z_m=round(y - h / 2, 3),
            )
        else:
            px, py, pz, rot = LAYOUT[key]
            p = AssetPlacement(
                asset_id=a.id,
                mode="floor",
                floor_id=floor.id,
                # the finger scanner is on the outside of the door but belongs to the room
                room_id=server_id if key == "door" else room_at(px, py),
                x_m=px,
                y_m=py,
                z_m=pz,
                rotation_deg=rot,
                mount="wall" if pz > 0.5 else "floor",
            )
        db.add(p)
        done["devices"] += 1

    for key, name, type_code, u_code, u_vendor, u_model, tag, os in UNBOUND:
        if key in have:
            continue
        add(
            key,
            name,
            type_code,
            asset_code=u_code,
            vendor=u_vendor,
            model=u_model,
            service_tag=tag,
            os_firmware=os,
            extra={"start_floor": 2, "followups": [FOLLOWUP[key]]},
        )
        done["unbound"] += 1

    if any(done.values()):
        audit(db, "seeded", "assets", row_id=floor.id, diff={"source": SOURCE, **done})
    db.commit()
    return done
