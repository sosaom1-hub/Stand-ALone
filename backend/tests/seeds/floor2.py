"""Test fixture: floor 2 of a sample building (rooms, fixtures, equipment).
Equipment is placeholders (name, type, place) for the IT team to complete; positions are object centres.
"""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import audit
from app.models import Asset, AssetEvent, AssetPlacement, AssetType, Building, Fixture, Floor, Rack, Room
from app.services.geometry import point_in_polygon, polygon_area

S = 24.3 / 1706  # metres per overview pixel
W, D, H = 24.3, 12.0, 2.7
PLAN_X, PLAN_Y = -24 * S, -132 * S
T = 0.1  # wall thickness
NOTE = "ข้อมูลตั้งต้นจากแบบชั้น 2 — กรุณาเติมรหัสทรัพย์สิน/รุ่น/SN/IP"


def px(x: float, y: float) -> tuple[float, float]:
    """overview pixel → metres on the floor"""
    return round((x - 24) * S, 2), round((y - 132) * S, 2)


# room edges (m), read off the overview
X_DINE, X_HR = px(607.5, 0)[0], px(1306.5, 0)[0]  # 8.31, 18.27
Y_WALK, Y_MAIN = px(0, 643)[1], px(0, 762)[1]  # 7.28, 8.97
# The server room is 4.8 × 2.7 m (SPEC §18.4, user 2026-11-13);
# the drawing showed it 6.12 × 2.21 m. Its glass back wall is the building's north wall, the door faces south.
X_SERVER, Y_SERVER = round(X_DINE + 4.8, 2), 2.7  # 13.11, 2.70
SERVER_DOOR_X = round(X_DINE + (-1.87 + 2.4), 2)  # HTML x −1.87 → 8.84; 0.92 m wide
# the sign over the door, outside (HTML DEFLB.DOOR); a label fixture is drawn at its z + h
SIGN_TEXT, SIGN_SUB = "ทางเข้าห้อง Server", "Server Room Entrance"
X_ELEC0, X_ELEC1 = px(237, 0)[0], px(647, 0)[0]  # 3.03, 8.87

HR_X0, HR_X1, HR_Y0, HR_Y1 = X_HR, W, 0.0, Y_MAIN


def hr(x: float, y: float) -> tuple[float, float]:
    """HR detail pixel → metres on the floor"""
    return (
        round(HR_X0 + (x - 90) * (HR_X1 - HR_X0) / (1696 - 90), 2),
        round(HR_Y0 + (y - 150) * (HR_Y1 - HR_Y0) / (930 - 150), 2),
    )


MGR_X0, MGR_Y0 = hr(284, 691)
MGR_X1 = hr(780, 0)[0]


Fx = tuple[str, float, float, float, float, float, dict[str, str]]  # kind, x, y, w, d, h, props


def rect(x0: float, y0: float, x1: float, y1: float) -> list[list[float]]:
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


ROOMS: list[tuple[str, str, list[list[float]], str]] = [
    ("ห้องอาหาร", "other", rect(0, 0, X_DINE, Y_WALK), "#f5efdf"),
    ("ห้อง Server", "server", rect(X_DINE, 0, X_SERVER, Y_SERVER), "#c8ecb0"),
    # the meeting room wraps round the server room's east side (the corner is drawn grey too)
    (
        "ห้องประชุม",
        "meeting",
        [
            [X_DINE, Y_SERVER],
            [X_SERVER, Y_SERVER],
            [X_SERVER, 0],
            [X_HR, 0],
            [X_HR, Y_WALK],
            [X_DINE, Y_WALK],
        ],
        "#e2e2e2",
    ),
    ("ทางเดิน", "corridor", rect(0, Y_WALK, X_HR, Y_MAIN), "#d6ecf5"),
    ("ห้อง HR และสนับสนุนองค์กร", "office", rect(X_HR, 0, W, Y_MAIN), "#cfe8fb"),
    ("ห้องผู้จัดการ HR", "office", rect(MGR_X0, MGR_Y0, MGR_X1, Y_MAIN), "#d5dbe3"),
    ("ห้องระบบไฟ", "electrical", rect(X_ELEC0, Y_MAIN, X_ELEC1, D), "#f6c9c9"),
]


def _seg(kind: str, x0: float, y0: float, x1: float, y1: float, h: float, props: dict[str, str]) -> Fx:
    """a straight wall/partition from (x0, y0) to (x1, y1), axis-aligned, as a centre + size fixture"""
    thick = T if kind == "wall" else 0.08
    if y0 == y1:
        return (kind, (x0 + x1) / 2, y0, abs(x1 - x0), thick, h, props)
    return (kind, x0, (y0 + y1) / 2, thick, abs(y1 - y0), h, props)


def _desk(x0: float, y0: float, x1: float, y1: float, label: str = "") -> Fx:
    return ("desk", (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, 0.75, {"label": label} if label else {})


def _hr_row(
    x0: float, x1: float, top: tuple[float, float], mid: float, bottom: tuple[float, float]
) -> list[Fx]:
    """two desks back to back with a screen between them (HR detail pixels)"""
    (ax, ay), (bx, by) = hr(x0, top[0]), hr(x1, top[1])
    (cx, cy), (dx, dy) = hr(x0, bottom[0]), hr(x1, bottom[1])
    my = hr(0, mid)[1]
    return [
        _desk(ax, ay, bx, by),
        _desk(cx, cy, dx, dy),
        _seg("partition", ax, my, bx, my, 1.2, {}),
    ]


DOOR_HR = (7.45, 8.85)  # on the HR west wall, onto the walkway
ENTRANCE_SIGN: Fx = (
    "label",
    SERVER_DOOR_X,
    round(Y_SERVER + 0.12, 2),
    1.0,
    0.05,
    0.1,
    {"text": SIGN_TEXT, "sub": SIGN_SUB},
)
# server room: front wall with the door, side wall, glass back wall inside the north wall
SERVER_WALLS: list[Fx] = [
    _seg("partition", X_DINE, Y_SERVER, round(SERVER_DOOR_X - 0.46, 2), Y_SERVER, H, {}),
    _seg("partition", round(SERVER_DOOR_X + 0.46, 2), Y_SERVER, X_SERVER, Y_SERVER, H, {}),
    _seg("partition", X_SERVER, 0, X_SERVER, Y_SERVER, H, {}),
    (
        "glass_wall",
        (X_DINE + X_SERVER) / 2,
        T + 0.04,
        X_SERVER - X_DINE,
        0.06,
        H,
        {"label": "ผนังกระจก + ม่านม้วน"},
    ),
    ("door", SERVER_DOOR_X, Y_SERVER, 0.92, 0.08, 2.1, {"label": "ประตูห้อง Server"}),
]
FIXTURES: list[Fx] = [
    # outer walls of the main block, with the electrical room hanging below the walkway
    _seg("wall", 0, T / 2, W, T / 2, H, {"side": "north"}),
    _seg("wall", T / 2, 0, T / 2, Y_MAIN, H, {"side": "west"}),
    _seg("wall", W - T / 2, 0, W - T / 2, Y_MAIN, H, {"side": "east"}),
    _seg("wall", 0, Y_MAIN, X_ELEC0, Y_MAIN, H, {"side": "south"}),
    _seg("wall", X_ELEC1, Y_MAIN, W, Y_MAIN, H, {"side": "south"}),
    _seg("wall", X_ELEC0, Y_MAIN, X_ELEC0, D, H, {}),
    _seg("wall", X_ELEC1, Y_MAIN, X_ELEC1, D, H, {}),
    _seg("wall", X_ELEC0, D - T / 2, X_ELEC1, D - T / 2, H, {}),
    # rooms
    _seg("partition", X_DINE, 0, X_DINE, Y_WALK, H, {}),
    *SERVER_WALLS,
    ENTRANCE_SIGN,
    _seg("partition", X_HR, 0, X_HR, DOOR_HR[0], H, {}),
    _seg("partition", X_HR, DOOR_HR[1], X_HR, Y_MAIN, H, {}),
    _seg("partition", MGR_X0, MGR_Y0, MGR_X1, MGR_Y0, H, {}),
    _seg("partition", MGR_X1, MGR_Y0, MGR_X1, Y_MAIN, H, {}),
    # doors (positions not drawn on the plan: placed where each room meets the walkway)
    ("opening", X_HR, sum(DOOR_HR) / 2, 0.1, DOOR_HR[1] - DOOR_HR[0], 2.1, {"label": "ประตู HR"}),
    ("opening", (X_ELEC0 + X_ELEC1) / 2, Y_MAIN, 1.0, 0.1, 2.1, {}),
    ("opening", MGR_X0 + 0.6, MGR_Y0, 0.9, 0.08, 2.1, {}),
    # dining room and meeting room (overview)
    _desk(*px(94, 186), *px(413, 287), "โต๊ะอาหาร"),
    _desk(*px(437, 352), *px(520, 579), "โต๊ะอาหาร"),
    _desk(*px(648, 352), *px(730, 579)),
    _desk(*px(771, 396), *px(1187, 502), "โต๊ะห้องประชุม"),
    # HR room (detail): three rows of back-to-back desks, a single desk, the manager's room
    *_hr_row(288, 1443, (190, 250), 253, (258, 318)),
    _desk(*hr(1461, 190), *hr(1631, 318)),
    *_hr_row(288, 1443, (492, 551), 556, (561, 620)),
    *_hr_row(889, 1431, (740, 799), 804, (809, 866)),
    _desk(*hr(339, 766), *hr(680, 894), "ผู้จัดการ HR"),
]

RACK = "ตู้ Rack 9U (ห้องระบบไฟ ชั้น 2)"


def _pc_ups(
    n: str, where: tuple[float, float], rot: int = 0
) -> list[tuple[str, str, str | None, dict[str, Any]]]:
    x, y = where
    desk = {"mode": "floor", "y_m": y, "z_m": 0.75, "rotation_deg": rot, "mount": "desk"}
    return [
        (f"PC {n}", "pc", None, {**desk, "x_m": round(x - 0.2, 2)}),
        (f"UPS {n}", "ups", None, {**desk, "x_m": round(x + 0.2, 2)}),
    ]


# PC / UPS boxes on the HR detail: (px x, row y) — top rows face south (screen), bottom rows face north
_HR_SEATS: list[tuple[float, float, int]] = [
    (480, 220, 0),
    (789, 220, 0),
    (1233, 220, 0),
    (479, 288, 180),
    (789, 288, 180),
    (1233, 288, 180),
    (1563, 254, 0),
    (461, 521, 0),
    (786, 521, 0),
    (1233, 521, 0),
    (459, 590, 180),
    (789, 590, 180),
    (1234, 590, 180),
    (1016, 770, 0),
    (1298, 770, 0),
    (1016, 838, 180),
    (1298, 838, 180),
]

EQUIPMENT: list[tuple[str, str, str | None, dict[str, Any]]] = [
    (
        "Aruba AP (ห้องอาหาร)",
        "access_point",
        "Aruba",
        {"mode": "floor", "x_m": px(184, 0)[0], "y_m": px(0, 362)[1], "z_m": 2.62, "mount": "ceiling"},
    ),
    (
        "Aruba AP (ห้องประชุม)",
        "access_point",
        "Aruba",
        {"mode": "floor", "x_m": px(1037, 0)[0], "y_m": px(0, 346)[1], "z_m": 2.62, "mount": "ceiling"},
    ),
    (
        "Aruba AP (ห้อง HR)",
        "access_point",
        "Aruba",
        {"mode": "floor", "x_m": hr(1341, 0)[0], "y_m": hr(0, 407)[1], "z_m": 2.62, "mount": "ceiling"},
    ),
    (
        "กล้องวงจรปิด (ห้อง HR)",
        "cctv",
        None,
        {"mode": "floor", "x_m": hr(1586, 0)[0], "y_m": hr(0, 814)[1], "z_m": 2.55, "mount": "ceiling"},
    ),
    # meeting room: the cabinet at the east wall and the speakerphone on the table
    (
        'ทีวี Samsung 75" (ห้องประชุม)',
        "tv_display",
        "Samsung",
        {
            "mode": "floor",
            "x_m": round(X_HR - 0.12, 2),
            "y_m": px(0, 459)[1],
            "z_m": 1.2,
            "rotation_deg": 270,
            "mount": "wall",
        },
    ),
    (
        "UPS Syndome (ห้องประชุม)",
        "ups",
        "Syndome",
        {"mode": "floor", "x_m": px(1257, 0)[0], "y_m": px(0, 400)[1], "rotation_deg": 270, "mount": "floor"},
    ),
    (
        "Mini PC (ห้องประชุม)",
        "pc",
        None,
        {
            "mode": "floor",
            "x_m": px(1257, 0)[0],
            "y_m": px(0, 520)[1],
            "z_m": 0.75,
            "rotation_deg": 270,
            "mount": "desk",
        },
    ),
    (
        "กล้อง Logitech Webcam (ห้องประชุม)",
        "webcam",
        "Logitech",
        {
            "mode": "floor",
            "x_m": round(X_HR - 0.15, 2),
            "y_m": px(0, 459)[1],
            "z_m": 1.85,
            "rotation_deg": 270,
            "mount": "wall",
        },
    ),
    (
        "ลำโพง Jabra (ห้องประชุม)",
        "microphone",
        "Jabra",
        {"mode": "floor", "x_m": px(1090, 0)[0], "y_m": px(0, 462)[1], "z_m": 0.75, "mount": "desk"},
    ),
    # electrical room: a 9U rack with two Cisco switches and a UPS, as on floor 1
    (
        RACK,
        "rack",
        None,
        {
            "mode": "floor",
            "x_m": px(599.5, 0)[0],
            "y_m": px(0, 890)[1],
            "rotation_deg": 270,
            "mount": "floor",
        },
    ),
    ("Cisco Switch ชั้น 2 #1", "switch", "Cisco", {"mode": "rack_u", "u_start": 9, "u_height": 1}),
    ("Cisco Switch ชั้น 2 #2", "switch", "Cisco", {"mode": "rack_u", "u_start": 8, "u_height": 1}),
    ("UPS (Rack 9U ชั้น 2)", "ups", None, {"mode": "rack_u", "u_start": 1, "u_height": 2}),
    *(e for i, (x, y, rot) in enumerate(_HR_SEATS, 1) for e in _pc_ups(f"HR #{i}", hr(x, y), rot)),
    *_pc_ups("ผู้จัดการ HR", hr(503, 830)),
]


def _hq(db: Session) -> Building:
    b = db.scalar(select(Building).where(Building.code == "HQ"))
    if b is None:
        b = Building(code="HQ", name="อาคารทดสอบ")
        db.add(b)
        db.flush()
    return b


def _floor2(db: Session) -> Floor | None:
    return db.scalar(select(Floor).join(Building).where(Building.code == "HQ", Floor.level == 2))


def seed_floor2(db: Session) -> bool:
    """Create floor 2 of HQ with rooms and fixtures. Returns False if floor 2 already exists
    (never overwrites a plan that users may have edited). Floor 1 is not touched."""
    b = _hq(db)
    if db.scalar(select(Floor).where(Floor.building_id == b.id, Floor.level == 2)):
        return False
    f = Floor(building_id=b.id, level=2, name="ชั้น 2", width_m=W, depth_m=D, height_m=H)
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
    audit(db, "seeded", "floors", row_id=f.id, diff={"level": 2, "source": "floor-2.jpg"})
    db.commit()
    return True


def seed_floor2_assets(db: Session) -> bool:
    """Add the floor 2 equipment as placeholders. Returns False if already seeded or there is no floor 2."""
    floor = _floor2(db)
    if floor is None or db.scalar(select(Asset.id).where(Asset.extra["seed"].astext == "floor2").limit(1)):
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
            extra={"seed": "floor2"},
            notes=NOTE,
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
                reason="ข้อมูลตั้งต้นจาก floor-2.jpg",
                after={"name": name, "type_code": type_code},
            )
        )
    audit(db, "seeded", "assets", row_id=floor.id, diff={"floor": 2, "count": len(EQUIPMENT)})
    db.commit()
    return True
