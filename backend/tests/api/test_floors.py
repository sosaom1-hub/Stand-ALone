from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog, Building, Fixture, Floor, Room
from tests.api.test_auth import login
from tests.factories import make_user
from tests.seeds.floor1 import seed_floor1


def signed_in(
    client: TestClient, db: Session, role: str = "it_system", username: str = "somchai"
) -> dict[str, str]:
    make_user(db, username=username, role=role)
    return {"X-CSRF-Token": login(client, username)}


@pytest.fixture
def floor1(db: Session) -> Floor:
    seed_floor1(db)
    return db.scalars(select(Floor).where(Floor.level == 1)).one()


ROOM = {
    "name": "ห้องประชุมเล็ก",
    "kind": "meeting",
    "polygon": [[5, 5], [8, 5], [8, 8], [5, 8]],
    "color": "#fde68a",
}


# ---- seed ----------------------------------------------------------------


def test_seed_floor1_matches_spec_and_is_idempotent(db: Session) -> None:
    assert seed_floor1(db) is True
    assert seed_floor1(db) is False  # second run changes nothing
    b = db.scalars(select(Building)).one()
    f = db.scalars(select(Floor)).one()
    assert (b.code, f.level, f.width_m, f.depth_m) == ("HQ", 1, 24.3, 12.2)
    rooms = {r.name: r for r in db.scalars(select(Room))}
    assert set(rooms) == {"ห้องระบบไฟ", "ห้องสนับสนุนองค์กร"}
    assert rooms["ห้องระบบไฟ"].kind == "electrical"
    kinds = sorted(x.kind for x in db.scalars(select(Fixture)))
    assert kinds.count("desk") == 1 and kinds.count("partition") == 2 and kinds.count("opening") == 1
    assert "label" in kinds and kinds.count("wall") >= 4


# ---- read ----------------------------------------------------------------


def test_buildings_and_floor_detail(client: TestClient, db: Session, floor1: Floor) -> None:
    signed_in(client, db, "it_operator")
    b = client.get("/api/v1/buildings").json()
    assert b[0]["code"] == "HQ" and b[0]["floors"][0]["level"] == 1
    d = client.get(f"/api/v1/floors/{floor1.id}").json()
    assert d["floor"]["name"] == "ชั้น 1" and d["floor"]["width_m"] == 24.3
    assert len(d["rooms"]) == 2 and len(d["fixtures"]) >= 9
    entrance = next(x for x in d["fixtures"] if x["kind"] == "label")
    assert entrance["props"]["text"] == "ทางเข้า"


def test_unknown_floor_404(client: TestClient, db: Session) -> None:
    signed_in(client, db, "it_operator")
    assert client.get("/api/v1/floors/00000000-0000-0000-0000-000000000000").status_code == 404


def test_read_requires_login(client: TestClient, floor1: Floor) -> None:
    assert client.get("/api/v1/buildings").status_code == 401


# ---- rooms ---------------------------------------------------------------


def test_room_crud_with_versions_and_audit(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    r = client.post("/api/v1/rooms", headers=h, json={**ROOM, "floor_id": str(floor1.id)})
    assert r.status_code == 201, r.text
    room = r.json()
    assert room["version"] == 1 and room["polygon"] == [[5, 5], [8, 5], [8, 8], [5, 8]]
    url = f"/api/v1/rooms/{room['id']}"
    r = client.patch(url, headers=h, json={"version": 1, "name": "ห้องประชุม A"})
    assert r.status_code == 200 and r.json()["version"] == 2
    stale = client.patch(url, headers=h, json={"version": 1, "name": "x"})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "VERSION_CONFLICT"
    assert stale.json()["error"]["details"]["current"]["name"] == "ห้องประชุม A"
    assert client.request("DELETE", url, headers=h, json={"version": 2}).status_code == 204
    assert client.get(url.replace("rooms", "floors")).status_code == 404  # sanity: wrong collection
    actions = [a.action for a in db.scalars(select(AuditLog).where(AuditLog.table_name == "rooms"))]
    assert actions == ["created", "updated", "deleted"]


def test_viewer_cannot_edit_rooms(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_operator")
    assert (
        client.post("/api/v1/rooms", headers=h, json={**ROOM, "floor_id": str(floor1.id)}).status_code == 403
    )


@pytest.mark.parametrize(
    ("polygon", "code"),
    [
        ([[0, 0], [1, 1]], "VALIDATION_ERROR"),  # < 3 points
        ([[0, 0], [1, 1], [2, 2]], "VALIDATION_ERROR"),  # zero area
        ([[0, 0], [30, 0], [30, 5], [0, 5]], "OUT_OF_BOUNDS"),  # wider than floor (24.3)
        ([[-1, 0], [2, 0], [2, 2]], "OUT_OF_BOUNDS"),
    ],
)
def test_room_polygon_validation(
    client: TestClient, db: Session, floor1: Floor, polygon: Any, code: str
) -> None:
    h = signed_in(client, db)
    r = client.post("/api/v1/rooms", headers=h, json={**ROOM, "polygon": polygon, "floor_id": str(floor1.id)})
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == code


# ---- fixtures ------------------------------------------------------------


def test_fixture_create_normalises_rotation(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    r = client.post(
        "/api/v1/fixtures",
        headers=h,
        json={
            "floor_id": str(floor1.id),
            "kind": "cabinet",
            "x_m": 3,
            "y_m": 3,
            "w_m": 1,
            "d_m": 0.5,
            "h_m": 1.8,
            "rotation_deg": 450,
            "props": {"note": "ตู้เก็บสาย"},
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["rotation_deg"] == 90


@pytest.mark.parametrize(
    ("over", "code"),
    [
        ({"kind": "spaceship"}, "VALIDATION_ERROR"),
        ({"w_m": 0}, "VALIDATION_ERROR"),
        ({"x_m": 40}, "OUT_OF_BOUNDS"),
    ],
)
def test_fixture_validation(
    client: TestClient, db: Session, floor1: Floor, over: dict[str, Any], code: str
) -> None:
    h = signed_in(client, db)
    body = {
        "floor_id": str(floor1.id),
        "kind": "desk",
        "x_m": 3,
        "y_m": 3,
        "w_m": 1,
        "d_m": 1,
        "h_m": 0.75,
        **over,
    }
    r = client.post("/api/v1/fixtures", headers=h, json=body)
    assert r.status_code == 422 and r.json()["error"]["code"] == code


def test_fixture_room_must_be_on_same_floor(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "admin")
    f2 = client.post(
        "/api/v1/floors",
        headers=h,
        json={
            "building_id": str(floor1.building_id),
            "level": 2,
            "name": "ชั้น 2",
            "width_m": 20,
            "depth_m": 10,
        },
    ).json()
    other_room = client.post("/api/v1/rooms", headers=h, json={**ROOM, "floor_id": f2["id"]}).json()
    r = client.post(
        "/api/v1/fixtures",
        headers=h,
        json={
            "floor_id": str(floor1.id),
            "room_id": other_room["id"],
            "kind": "desk",
            "x_m": 3,
            "y_m": 3,
            "w_m": 1,
            "d_m": 1,
            "h_m": 0.75,
        },
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "ROOM_NOT_ON_FLOOR"


# ---- floors --------------------------------------------------------------


def test_floor_admin_rules(client: TestClient, db: Session, floor1: Floor) -> None:
    he = signed_in(client, db, "it_system")
    new = {"building_id": str(floor1.building_id), "level": 2, "name": "ชั้น 2", "width_m": 24, "depth_m": 12}
    assert client.post("/api/v1/floors", headers=he, json=new).status_code == 403

    admin = TestClient(client.app)
    ha = signed_in(admin, db, "admin", username="boss")
    r = admin.post("/api/v1/floors", headers=ha, json=new)
    assert r.status_code == 201 and r.json()["height_m"] == 2.7
    dup = admin.post("/api/v1/floors", headers=ha, json=new)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "DUPLICATE_LEVEL"

    # floor 1 cannot shrink below its rooms/fixtures, and cannot be deleted while it has content
    url1 = f"/api/v1/floors/{floor1.id}"
    shrink = admin.patch(url1, headers=ha, json={"version": 1, "width_m": 10})
    assert shrink.status_code == 409 and shrink.json()["error"]["code"] == "OUT_OF_BOUNDS"
    grow = admin.patch(url1, headers=ha, json={"version": 1, "width_m": 30})
    assert grow.status_code == 200 and grow.json()["version"] == 2
    busy = admin.request("DELETE", url1, headers=ha, json={"version": 2})
    assert busy.status_code == 409 and busy.json()["error"]["code"] == "FLOOR_NOT_EMPTY"

    empty = r.json()
    assert (
        admin.request(
            "DELETE", f"/api/v1/floors/{empty['id']}", headers=ha, json={"version": empty["version"]}
        ).status_code
        == 204
    )


def test_fixture_update_move_and_delete(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    desk = next(x for x in db.scalars(select(Fixture).where(Fixture.kind == "desk")))
    url = f"/api/v1/fixtures/{desk.id}"
    r = client.patch(url, headers=h, json={"version": 1, "x_m": 10, "rotation_deg": -90})
    assert r.status_code == 200, r.text
    assert (r.json()["x_m"], r.json()["rotation_deg"], r.json()["version"]) == (10, 270, 2)
    out = client.patch(url, headers=h, json={"version": 2, "y_m": 99})
    assert out.status_code == 422 and out.json()["error"]["code"] == "OUT_OF_BOUNDS"
    stale = client.patch(url, headers=h, json={"version": 1, "x_m": 11})
    assert stale.status_code == 409
    assert client.request("DELETE", url, headers=h, json={"version": 1}).status_code == 409
    assert client.request("DELETE", url, headers=h, json={"version": 2}).status_code == 204
    assert client.patch(url, headers=h, json={"version": 2, "x_m": 1}).status_code == 404


def test_missing_objects_404(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "admin")
    nope = "00000000-0000-0000-0000-000000000000"
    assert client.patch(f"/api/v1/rooms/{nope}", headers=h, json={"version": 1}).status_code == 404
    assert (
        client.request("DELETE", f"/api/v1/floors/{nope}", headers=h, json={"version": 1}).status_code == 404
    )
    assert client.post("/api/v1/rooms", headers=h, json={**ROOM, "floor_id": nope}).status_code == 404
    r = client.post(
        "/api/v1/floors",
        headers=h,
        json={"building_id": nope, "level": 9, "name": "x", "width_m": 5, "depth_m": 5},
    )
    assert r.status_code == 404


def test_room_polygon_update_checked_against_floor(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    room = db.scalars(select(Room).where(Room.kind == "electrical")).one()
    url = f"/api/v1/rooms/{room.id}"
    bad = client.patch(url, headers=h, json={"version": 1, "polygon": [[0, 0], [50, 0], [50, 5]]})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "OUT_OF_BOUNDS"
    ok = client.patch(
        url, headers=h, json={"version": 1, "polygon": [[0, 1], [5, 1], [5, 7], [0, 7]], "color": None}
    )
    assert ok.status_code == 200 and ok.json()["color"] is None and ok.json()["polygon"][1] == [5, 1]


# ---- room label position (SPEC §27) ---------------------------------------


def _elec(db: Session) -> Room:
    return db.scalars(select(Room).where(Room.kind == "electrical")).one()


def test_room_label_starts_automatic_and_can_be_placed_and_reset(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    room = _elec(db)
    url = f"/api/v1/rooms/{room.id}"
    d = client.get(f"/api/v1/floors/{floor1.id}").json()
    seeded = next(r for r in d["rooms"] if r["id"] == str(room.id))
    assert (seeded["label_x_m"], seeded["label_y_m"]) == (None, None)  # null pair = automatic
    r = client.patch(url, headers=h, json={"version": 1, "label_x_m": 20.5, "label_y_m": 11.0})
    assert r.status_code == 200, r.text
    assert (r.json()["label_x_m"], r.json()["label_y_m"]) == (20.5, 11.0) and r.json()["version"] == 2
    # a label may sit outside its room (a small room's name) as long as it is on the floor
    d = client.get(f"/api/v1/floors/{floor1.id}").json()
    assert next(x for x in d["rooms"] if x["id"] == str(room.id))["label_x_m"] == 20.5
    # moving the corners leaves a placed label where it is
    r = client.patch(url, headers=h, json={"version": 2, "polygon": [[0, 1], [5, 1], [5, 7], [0, 7]]})
    assert r.status_code == 200 and r.json()["label_x_m"] == 20.5
    r = client.patch(url, headers=h, json={"version": 3, "label_x_m": None, "label_y_m": None})
    assert r.status_code == 200 and (r.json()["label_x_m"], r.json()["label_y_m"]) == (None, None)
    diffs = [a.diff for a in db.scalars(select(AuditLog).where(AuditLog.table_name == "rooms"))]
    assert {"label_x_m": 20.5, "label_y_m": 11.0} in diffs


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"label_x_m": 3.0}, "VALIDATION_ERROR"),  # one without the other
        ({"label_x_m": 3.0, "label_y_m": None}, "VALIDATION_ERROR"),
        ({"label_x_m": 30.0, "label_y_m": 5.0}, "OUT_OF_BOUNDS"),  # floor is 24.3 wide
        ({"label_x_m": 3.0, "label_y_m": -1.0}, "OUT_OF_BOUNDS"),
    ],
)
def test_room_label_position_is_checked(
    client: TestClient, db: Session, floor1: Floor, body: dict[str, Any], code: str
) -> None:
    h = signed_in(client, db)
    r = client.patch(f"/api/v1/rooms/{_elec(db).id}", headers=h, json={"version": 1, **body})
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == code


def test_room_label_move_needs_plan_edit_and_current_version(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    url = f"/api/v1/rooms/{_elec(db).id}"
    at = {"version": 1, "label_x_m": 2, "label_y_m": 2}
    op = signed_in(client, db, "it_operator", "op")
    assert client.patch(url, headers=op, json=at).status_code == 403
    h = signed_in(client, db, "it_system", "sys")
    assert client.patch(url, headers=h, json=at).status_code == 200
    stale = client.patch(url, headers=h, json={"version": 1, "label_x_m": 3, "label_y_m": 3})
    assert stale.status_code == 409


def test_admin_creates_a_building_then_its_first_floor(client: TestClient, db: Session) -> None:
    from tests.api.test_checks import signed_in

    h = signed_in(client, db, "admin")
    r = client.post("/api/v1/buildings", headers=h, json={"code": "B2", "name": "Warehouse"})
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["name"] == "Warehouse" and b["floors"] == []
    assert client.post("/api/v1/buildings", headers=h, json={"code": "B2", "name": "x"}).status_code == 409
    f = client.post(
        "/api/v1/floors",
        headers=h,
        json={"building_id": b["id"], "level": 1, "name": "G", "width_m": 10, "depth_m": 8},
    )
    assert f.status_code == 201, f.text
    names = {
        x["name"]: [fl["name"] for fl in x["floors"]]
        for x in client.get("/api/v1/buildings", headers=h).json()
    }
    assert names["Warehouse"] == ["G"]


def test_only_admin_creates_buildings(client: TestClient, db: Session) -> None:
    from tests.api.test_checks import signed_in

    h = signed_in(client, db, "it_system")
    assert client.post("/api/v1/buildings", headers=h, json={"code": "B3", "name": "x"}).status_code == 403
