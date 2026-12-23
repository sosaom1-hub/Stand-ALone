from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Asset, AssetPlacement, Floor
from tests.api.test_auth import login
from tests.factories import make_user
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets

API = "/api/v1"


def signed_in(
    client: TestClient, db: Session, role: str = "it_system", username: str = "somchai"
) -> dict[str, str]:
    make_user(db, username=username, role=role)
    return {"X-CSRF-Token": login(client, username)}


@pytest.fixture
def floor1(db: Session) -> Floor:
    seed_floor1(db)
    seed_floor1_assets(db)
    return db.scalars(select(Floor).where(Floor.level == 1)).one()


def by_name(db: Session, name: str) -> Asset:
    return db.scalars(select(Asset).where(Asset.name == name)).one()


def new_asset(client: TestClient, h: dict[str, str], **body: Any) -> dict[str, Any]:
    r = client.post(f"{API}/assets", headers=h, json=body)
    assert r.status_code == 201, r.text
    return dict(r.json())


def place(client: TestClient, h: dict[str, str], asset_id: Any, **body: Any) -> Any:
    return client.put(f"{API}/assets/{asset_id}/placement", headers=h, json=body)


RACK = "ตู้ Rack 9U (ห้องระบบไฟ)"


# ---- seed ----------------------------------------------------------------


def test_floor1_equipment_seed(client: TestClient, db: Session, floor1: Floor) -> None:
    assert seed_floor1_assets(db) is False  # idempotent
    signed_in(client, db, "it_operator")
    d = client.get(f"{API}/floors/{floor1.id}").json()
    assert len(d["assets"]) == 11
    names = {a["asset"]["name"]: a for a in d["assets"]}
    assert names["Aruba AP #2"]["placement"]["room_id"] is not None  # auto-detected support room
    pabx = names["ตู้สาขาโทรศัพท์ Panasonic"]["placement"]
    assert pabx["mode"] == "floor" and pabx["mount"] == "wall"
    rack = by_name(db, RACK)
    assert d["racks"] == {str(rack.id): 9}  # U capacity of every rack on the floor, for the 3D view
    r = client.get(f"{API}/racks/{rack.id}").json()
    assert r["u_capacity"] == 9
    assert [(s["name"], s["u_start"], s["u_height"]) for s in r["slots"]] == [
        ("Cisco Switch #1", 9, 1),
        ("Cisco Switch #2", 8, 1),
        ("UPS (Rack 9U)", 1, 2),
    ]
    assert r["free"] == [[3, 7]] and r["used_u"] == 4


# ---- floor placement -----------------------------------------------------


def test_move_on_floor_detects_room_and_records_event(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    ap = by_name(db, "Aruba AP #1")
    pl = client.get(f"{API}/assets/{ap.id}/placement").json()
    assert pl["room_id"] is None  # open area
    r = place(
        client,
        h,
        ap.id,
        mode="floor",
        version=pl["version"],
        floor_id=str(floor1.id),
        x_m=2,
        y_m=3,
        mount="ceiling",
        z_m=2.6,
    )
    assert r.status_code == 200, r.text
    assert r.json()["room_name"] == "ห้องระบบไฟ" and r.json()["version"] == pl["version"] + 1
    ev = client.get(f"{API}/assets/{ap.id}/events").json()[0]
    assert ev["kind"] == "moved"
    assert ev["before"]["x_m"] == 12.08 and ev["after"]["x_m"] == 2


def test_floor_placement_rules(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    ap = by_name(db, "Aruba AP #1")
    v = client.get(f"{API}/assets/{ap.id}/placement").json()["version"]
    out = place(client, h, ap.id, mode="floor", version=v, floor_id=str(floor1.id), x_m=99, y_m=1)
    assert out.status_code == 422 and out.json()["error"]["code"] == "OUT_OF_BOUNDS"
    stale = place(client, h, ap.id, mode="floor", version=v + 5, floor_id=str(floor1.id), x_m=1, y_m=1)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "VERSION_CONFLICT"
    bad_mode = place(client, h, ap.id, mode="teleport", version=v)
    assert bad_mode.status_code == 422


def test_viewer_cannot_move(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_operator")
    ap = by_name(db, "Aruba AP #1")
    assert place(client, h, ap.id, mode="unplaced", version=1).status_code == 403


# ---- rack slots ----------------------------------------------------------


def test_rack_slot_rules(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    sw = new_asset(client, h, name="Switch ใหม่", type_code="switch")
    taken = place(client, h, sw["id"], mode="rack_u", version=0, container_id=str(rack.id), u_start=8)
    assert taken.status_code == 409
    err = taken.json()["error"]
    assert err["code"] == "U_SLOT_OCCUPIED" and "Cisco Switch #2" in err["message"]
    too_high = place(client, h, sw["id"], mode="rack_u", version=0, container_id=str(rack.id), u_start=10)
    assert too_high.status_code == 422 and too_high.json()["error"]["code"] == "U_OUT_OF_RANGE"
    ok = place(client, h, sw["id"], mode="rack_u", version=0, container_id=str(rack.id), u_start=5)
    assert ok.status_code == 200 and ok.json()["u_height"] == 1  # type default
    assert client.get(f"{API}/racks/{rack.id}").json()["free"] == [[6, 7], [3, 4]]


def test_only_rack_mountable_types_take_u_slots(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    pc = by_name(db, "PC เคาน์เตอร์")
    v = client.get(f"{API}/assets/{pc.id}/placement").json()["version"]
    r = place(client, h, pc.id, mode="rack_u", version=v, container_id=str(rack.id), u_start=4)
    assert r.status_code == 422 and r.json()["error"]["code"] == "NOT_RACK_MOUNTABLE"


def test_mini_rack_has_no_u_but_accepts_contents(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    mini = new_asset(client, h, name="แรคจิ๋ว ทดสอบ", type_code="mini_rack")
    place(client, h, mini["id"], mode="floor", version=0, floor_id=str(floor1.id), x_m=1, y_m=9)
    srv = new_asset(client, h, name="Dell tower", type_code="server")
    r = place(client, h, srv["id"], mode="rack_u", version=0, container_id=mini["id"], u_start=1)
    assert r.status_code == 422 and r.json()["error"]["code"] == "RACK_HAS_NO_U"
    r = place(client, h, srv["id"], mode="container", version=0, container_id=mini["id"], local_x_m=0.1)
    assert r.status_code == 200, r.text
    assert client.get(f"{API}/racks/{mini['id']}").json()["contents"][0]["name"] == "Dell tower"
    # contents of a rack on floor 1 are part of the floor view
    names = {a["asset"]["name"] for a in client.get(f"{API}/floors/{floor1.id}").json()["assets"]}
    assert "Dell tower" in names


def test_container_rules(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    other = new_asset(client, h, name="Rack 42U", type_code="rack", u_capacity=42)
    nest = place(client, h, other["id"], mode="container", version=0, container_id=str(rack.id))
    assert nest.status_code == 422 and nest.json()["error"]["code"] == "CONTAINER_NESTING"
    pc = by_name(db, "PC เคาน์เตอร์")
    v = client.get(f"{API}/assets/{pc.id}/placement").json()["version"]
    not_rack = place(
        client, h, pc.id, mode="container", version=v, container_id=str(by_name(db, "Aruba AP #1").id)
    )
    assert not_rack.status_code == 422 and not_rack.json()["error"]["code"] == "NOT_A_CONTAINER"


def test_db_rejects_overlapping_slots_even_without_the_app(db: Session, floor1: Floor) -> None:
    rack = by_name(db, RACK)
    sw2 = by_name(db, "Cisco Switch #2")
    with pytest.raises(IntegrityError) as e:
        db.execute(text("UPDATE asset_placements SET u_start = 9 WHERE asset_id = :a"), {"a": sw2.id})
        db.flush()
    db.rollback()
    assert "asset_placements_no_u_overlap" in str(e.value)
    assert db.get(AssetPlacement, sw2.id) is not None and rack is not None


def test_unplace_frees_the_slot(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    sw2 = by_name(db, "Cisco Switch #2")
    v = client.get(f"{API}/assets/{sw2.id}/placement").json()["version"]
    assert place(client, h, sw2.id, mode="unplaced", version=v).status_code == 200
    assert client.get(f"{API}/racks/{rack.id}").json()["free"] == [[3, 8]]


def test_deleting_an_asset_takes_it_out_of_the_rack(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    ups = by_name(db, "UPS (Rack 9U)")
    r = client.request(
        "DELETE", f"{API}/assets/{ups.id}", headers=h, json={"version": ups.version, "reason": "ส่งซ่อม"}
    )
    assert r.status_code == 204
    assert client.get(f"{API}/assets/{ups.id}/placement").json()["mode"] == "unplaced"
    assert client.get(f"{API}/racks/{rack.id}").json()["free"] == [[1, 7]]


def test_rack_with_contents_cannot_be_deleted_or_shrunk(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    r = client.request(
        "DELETE", f"{API}/assets/{rack.id}", headers=h, json={"version": rack.version, "reason": "x x"}
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONTAINER_NOT_EMPTY"
    small = client.patch(f"{API}/racks/{rack.id}", headers=h, json={"u_capacity": 8})
    assert small.status_code == 409 and small.json()["error"]["code"] == "U_IN_USE"
    big = client.patch(f"{API}/racks/{rack.id}", headers=h, json={"u_capacity": 12})
    assert big.status_code == 200 and big.json()["u_capacity"] == 12


def test_new_rack_gets_capacity(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = new_asset(client, h, name="Rack 42U", type_code="rack", u_capacity=42)
    assert client.get(f"{API}/racks/{rack['id']}").json()["u_capacity"] == 42
    default = new_asset(client, h, name="Rack default", type_code="rack")
    assert client.get(f"{API}/racks/{default['id']}").json()["u_capacity"] == 42
    sw = new_asset(client, h, name="sw", type_code="switch")
    assert client.get(f"{API}/racks/{sw['id']}").status_code == 404


# ---- floors know about placed equipment ----------------------------------


def test_floor_with_equipment_cannot_be_deleted_or_shrunk(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db, "admin")
    # remove rooms + fixtures so only equipment remains
    db.execute(text("DELETE FROM fixtures; DELETE FROM rooms"))
    db.commit()
    f = client.get(f"{API}/floors/{floor1.id}").json()["floor"]
    r = client.request("DELETE", f"{API}/floors/{floor1.id}", headers=h, json={"version": f["version"]})
    assert r.status_code == 409 and r.json()["error"]["code"] == "FLOOR_NOT_EMPTY"
    r = client.patch(f"{API}/floors/{floor1.id}", headers=h, json={"version": f["version"], "width_m": 15})
    assert r.status_code == 409 and r.json()["error"]["code"] == "OUT_OF_BOUNDS"  # AP #2 is at x=22.25


def test_type_change_guards(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    sw = by_name(db, "Cisco Switch #1")
    r = client.patch(f"{API}/assets/{sw.id}", headers=h, json={"version": sw.version, "type_code": "pc"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "NOT_RACK_MOUNTABLE"
    rack = by_name(db, RACK)
    r = client.patch(
        f"{API}/assets/{rack.id}", headers=h, json={"version": rack.version, "type_code": "other"}
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONTAINER_NOT_EMPTY"
    # an empty rack can become a mini rack; it keeps a rack row
    empty = new_asset(client, h, name="Rack ว่าง", type_code="rack", u_capacity=12)
    r = client.patch(f"{API}/assets/{empty['id']}", headers=h, json={"version": 1, "type_code": "other"})
    assert r.status_code == 200
    assert client.get(f"{API}/racks/{empty['id']}").status_code == 404  # no longer a container


def test_moving_deleted_or_missing_assets(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="AP ชั่วคราว", type_code="access_point")
    client.request("DELETE", f"{API}/assets/{a['id']}", headers=h, json={"version": 1, "reason": "ทดสอบ"})
    r = place(client, h, a["id"], mode="floor", version=0, floor_id=str(floor1.id), x_m=1, y_m=1)
    assert r.status_code == 409 and r.json()["error"]["code"] == "ASSET_DELETED"
    nope = "00000000-0000-0000-0000-000000000000"
    assert place(client, h, nope, mode="unplaced", version=0).status_code == 404
    assert client.get(f"{API}/assets/{nope}/placement").status_code == 404
    assert client.get(f"{API}/racks/{nope}").status_code == 404
    b = new_asset(client, h, name="AP ใหม่", type_code="access_point")
    r = place(client, h, b["id"], mode="floor", version=0, floor_id=nope, x_m=1, y_m=1)
    assert r.status_code == 404


def test_explicit_room_must_be_on_the_floor(client: TestClient, db: Session, floor1: Floor) -> None:
    ha = signed_in(client, db, "admin")
    f2 = client.post(
        f"{API}/floors",
        headers=ha,
        json={
            "building_id": str(floor1.building_id),
            "level": 2,
            "name": "ชั้น 2",
            "width_m": 20,
            "depth_m": 10,
        },
    ).json()
    room2 = client.post(
        f"{API}/rooms",
        headers=ha,
        json={
            "floor_id": f2["id"],
            "name": "ห้อง Server",
            "kind": "server",
            "polygon": [[0, 0], [5, 0], [5, 5], [0, 5]],
        },
    ).json()
    a = new_asset(client, ha, name="AP", type_code="access_point")
    r = place(
        client,
        ha,
        a["id"],
        mode="floor",
        version=0,
        floor_id=str(floor1.id),
        x_m=1,
        y_m=1,
        room_id=room2["id"],
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "ROOM_NOT_ON_FLOOR"
    ok = place(client, ha, a["id"], mode="floor", version=0, floor_id=f2["id"], x_m=1, y_m=1)
    assert ok.json()["room_name"] == "ห้อง Server"


# ---- swapping two devices in a rack ------------------------------------------


def _pv(client: TestClient, asset_id: Any) -> int:
    return int(client.get(f"{API}/assets/{asset_id}/placement").json()["version"])


def test_swap_neighbours_atomically(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    ups = by_name(db, "UPS (Rack 9U)")  # U1-U2
    sw2 = by_name(db, "Cisco Switch #2")  # U8
    # put a 2U server right above the UPS so the two are neighbours: U3-U4
    srv = new_asset(client, h, name="Server 2U", type_code="server")
    place(client, h, srv["id"], mode="rack_u", version=0, container_id=str(rack.id), u_start=3)
    r = client.post(
        f"{API}/racks/{rack.id}/swap",
        headers=h,
        json={
            "a": srv["id"],
            "a_version": _pv(client, srv["id"]),
            "b": str(ups.id),
            "b_version": _pv(client, ups.id),
        },
    )
    assert r.status_code == 200, r.text
    slots = {s["name"]: (s["u_start"], s["u_height"]) for s in r.json()["slots"]}
    assert slots["Server 2U"] == (1, 2) and slots["UPS (Rack 9U)"] == (3, 2)
    kinds = [e["kind"] for e in client.get(f"{API}/assets/{ups.id}/events").json()]
    assert kinds[0] == "moved"
    # different heights keep the pair's combined span: 1U switch (U8) <-> 1U switch (U9)
    sw1 = by_name(db, "Cisco Switch #1")
    r = client.post(
        f"{API}/racks/{rack.id}/swap",
        headers=h,
        json={
            "a": str(sw1.id),
            "a_version": _pv(client, sw1.id),
            "b": str(sw2.id),
            "b_version": _pv(client, sw2.id),
        },
    )
    slots = {s["name"]: s["u_start"] for s in r.json()["slots"]}
    assert (slots["Cisco Switch #1"], slots["Cisco Switch #2"]) == (8, 9)


def test_swap_rejects_stale_versions_and_foreign_devices(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    sw1, sw2 = by_name(db, "Cisco Switch #1"), by_name(db, "Cisco Switch #2")
    stale = client.post(
        f"{API}/racks/{rack.id}/swap",
        headers=h,
        json={"a": str(sw1.id), "a_version": 99, "b": str(sw2.id), "b_version": _pv(client, sw2.id)},
    )
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "VERSION_CONFLICT"
    ap = by_name(db, "Aruba AP #1")
    r = client.post(
        f"{API}/racks/{rack.id}/swap",
        headers=h,
        json={
            "a": str(sw1.id),
            "a_version": _pv(client, sw1.id),
            "b": str(ap.id),
            "b_version": _pv(client, ap.id),
        },
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "NOT_IN_RACK"


def test_swap_that_would_overlap_a_third_device_is_refused(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    ups = by_name(db, "UPS (Rack 9U)")  # U1-U2 (2U)
    sw2 = by_name(db, "Cisco Switch #2")  # U8
    sw1 = by_name(db, "Cisco Switch #1")  # U9
    # swapping 1U @U8 with 2U @U1-2: UPS would land on U7-U8 (ok) and switch on U1 — fine; but
    # swapping UPS with sw1 (U9): UPS -> U8-U9 collides with sw2 at U8
    r = client.post(
        f"{API}/racks/{rack.id}/swap",
        headers=h,
        json={
            "a": str(ups.id),
            "a_version": _pv(client, ups.id),
            "b": str(sw1.id),
            "b_version": _pv(client, sw1.id),
        },
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "U_SLOT_OCCUPIED"
    # nothing moved
    slots = {s["name"]: s["u_start"] for s in client.get(f"{API}/racks/{rack.id}").json()["slots"]}
    assert slots == {"Cisco Switch #1": 9, "Cisco Switch #2": 8, "UPS (Rack 9U)": 1}
    assert sw2 is not None


def test_viewer_cannot_swap(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_operator")
    rack = by_name(db, RACK)
    sw1, sw2 = by_name(db, "Cisco Switch #1"), by_name(db, "Cisco Switch #2")
    r = client.post(
        f"{API}/racks/{rack.id}/swap",
        headers=h,
        json={"a": str(sw1.id), "a_version": 1, "b": str(sw2.id), "b_version": 1},
    )
    assert r.status_code == 403


# ---- multiple floors -------------------------------------------------------


def _floor2(client: TestClient, db: Session, floor1: Floor) -> dict[str, Any]:
    make_user(db, username="boss", role="admin")
    ha = {"X-CSRF-Token": login(client, "boss")}
    r = client.post(
        f"{API}/floors",
        headers=ha,
        json={
            "building_id": str(floor1.building_id),
            "level": 2,
            "name": "ชั้น 2",
            "width_m": 20,
            "depth_m": 10,
        },
    )
    assert r.status_code == 201, r.text
    client.post(f"{API}/auth/logout", headers=ha)
    return dict(r.json())


def test_admin_adds_floor_2_and_it_is_listed_in_order(client: TestClient, db: Session, floor1: Floor) -> None:
    f2 = _floor2(client, db, floor1)
    signed_in(client, db, "it_operator")
    floors = client.get(f"{API}/buildings").json()[0]["floors"]
    assert [f["level"] for f in floors] == [1, 2]
    d = client.get(f"{API}/floors/{f2['id']}").json()
    assert (d["rooms"], d["fixtures"], d["assets"], d["plan_image"]) == ([], [], [], None)


def test_move_rack_to_another_floor_takes_its_contents(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    f2 = _floor2(client, db, floor1)
    h = signed_in(client, db, "it_system")
    rack = by_name(db, RACK)
    p = client.get(f"{API}/assets/{rack.id}/placement").json()
    r = place(client, h, rack.id, mode="floor", version=p["version"], floor_id=f2["id"], x_m=5, y_m=5)
    assert r.status_code == 200, r.text
    assert (r.json()["floor_id"], r.json()["room_id"]) == (f2["id"], None)  # no rooms on floor 2 yet

    on2 = {a["asset"]["name"] for a in client.get(f"{API}/floors/{f2['id']}").json()["assets"]}
    on1 = {a["asset"]["name"] for a in client.get(f"{API}/floors/{floor1.id}").json()["assets"]}
    assert {RACK, "Cisco Switch #1", "Cisco Switch #2", "UPS (Rack 9U)"} <= on2
    assert not on1 & on2

    events = client.get(f"{API}/assets/{rack.id}/events").json()
    assert events[0]["kind"] == "moved" and events[0]["after"]["floor_id"] == f2["id"]


def test_move_to_another_floor_checks_that_floors_bounds(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    f2 = _floor2(client, db, floor1)
    h = signed_in(client, db, "it_system")
    ap = by_name(db, "Aruba AP #1")
    p = client.get(f"{API}/assets/{ap.id}/placement").json()
    r = place(
        client, h, ap.id, mode="floor", version=p["version"], floor_id=f2["id"], x_m=22, y_m=5
    )  # floor 2 is 20 m
    assert r.status_code == 422


# ---- desk placement (SPEC §15.6) ----------------------------------------


def test_desk_mount_round_trips(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="โน้ตบุ๊ก หน้าเคาน์เตอร์", type_code="laptop")
    r = place(
        client,
        h,
        a["id"],
        mode="floor",
        version=0,
        floor_id=str(floor1.id),
        x_m=10.0,
        y_m=2.5,
        z_m=0.75,
        mount="desk",
    )
    assert r.status_code == 200, r.text
    assert (r.json()["mount"], r.json()["z_m"]) == ("desk", 0.75)
    d = client.get(f"{API}/floors/{floor1.id}").json()
    p = next(x["placement"] for x in d["assets"] if x["asset"]["id"] == a["id"])
    assert (p["mount"], p["z_m"]) == ("desk", 0.75)
    # taken off the desk again: back on the floor
    v = r.json()["version"]
    r = place(
        client,
        h,
        a["id"],
        mode="floor",
        version=v,
        floor_id=str(floor1.id),
        x_m=10.0,
        y_m=6.0,
        z_m=0,
        mount="floor",
    )
    assert (r.json()["mount"], r.json()["z_m"]) == ("floor", 0)


def test_z_cannot_exceed_floor_height(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="ของลอยฟ้า", type_code="laptop")
    r = place(
        client,
        h,
        a["id"],
        mode="floor",
        version=0,
        floor_id=str(floor1.id),
        x_m=10.0,
        y_m=2.5,
        z_m=floor1.height_m + 0.01,
        mount="desk",
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "ABOVE_CEILING"
    r = place(
        client,
        h,
        a["id"],
        mode="floor",
        version=0,
        floor_id=str(floor1.id),
        x_m=10.0,
        y_m=2.5,
        z_m=floor1.height_m,
        mount="ceiling",
    )
    assert r.status_code == 200, r.text
