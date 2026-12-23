"""Search across floors (Task 16, SPEC §9): name, asset code, serial number, IP or hostname → where it is."""

import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Asset, Floor
from tests.api.test_asset_table import floor1
from tests.api.test_placement import new_asset, place, signed_in

__all__ = ["floor1"]  # fixture
API = "/api/v1/search"


def search(client: TestClient, q: str, **params: Any) -> list[dict[str, Any]]:
    r = client.get(API, params={"q": q, **params})
    assert r.status_code == 200, r.text
    return list(r.json())


def test_finds_a_device_inside_a_rack_and_says_where_it_is(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    signed_in(client, db, "it_operator")
    hit = next(x for x in search(client, "Cisco Switch #1") if x["name"] == "Cisco Switch #1")
    assert hit["floor_id"] == str(floor1.id) and hit["floor_level"] == 1
    assert hit["floor_name"] == floor1.name and hit["room_name"] == "ห้องระบบไฟ"  # the rack's room
    assert hit["placed"] is True and hit["matched"] == "name"


def test_code_serial_ip_and_hostname_each_find_it_and_say_which_matched(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    a = new_asset(
        client,
        h,
        name="PC บัญชี",
        type_code="pc",
        asset_code="IT2201-02-0002",
        serial_no="5CG1234XYZ",
        ip_address="192.168.2.57",
        hostname="acc-pc-01",
    )
    assert (
        place(client, h, a["id"], mode="floor", version=0, floor_id=str(floor1.id), x_m=3, y_m=3).status_code
        == 200
    )
    for q, field in (
        ("it2201-02-0002", "asset_code"),
        ("5CG1234", "serial_no"),
        ("192.168.2.57", "ip_address"),
        ("acc-pc", "hostname"),
        ("บัญชี", "name"),
    ):
        hits = search(client, q)
        assert hits and hits[0]["id"] == a["id"], q
        assert hits[0]["matched"] == field, q
    assert search(client, "192.168.2.57")[0]["matched_value"] == "192.168.2.57"  # an address, not a network


def test_exact_codes_come_before_names_that_merely_contain_the_text(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    new_asset(client, h, name="สาย SW-01 สำรอง", type_code="other")
    exact = new_asset(client, h, name="Core switch", type_code="switch", asset_code="SW-01")
    assert search(client, "SW-01")[0]["id"] == exact["id"]


def test_not_yet_placed_devices_are_found_too_and_say_so(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    new_asset(client, h, name="จอรอวาง", type_code="monitor")
    hit = search(client, "จอรอวาง")[0]
    assert hit["placed"] is False and hit["floor_id"] is None and hit["floor_level"] is None


def test_deleted_devices_and_empty_queries_give_nothing(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="เครื่องที่ลบแล้ว", type_code="pc")
    gone = db.get(Asset, uuid.UUID(a["id"]))
    assert gone is not None
    gone.deleted_at = datetime.now(UTC)
    db.commit()
    assert search(client, "เครื่องที่ลบแล้ว") == []
    assert search(client, "   ") == []


def test_limit_defaults_to_20_and_is_capped(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    for i in range(25):
        new_asset(client, h, name=f"PC ห้องเรียน {i:02d}", type_code="pc")
    assert len(search(client, "ห้องเรียน")) == 20
    assert len(search(client, "ห้องเรียน", limit=5)) == 5
    assert client.get(API, params={"q": "x", "limit": 500}).status_code == 422


def test_a_floor_level_is_given_for_items_waiting_from_an_import(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="สแกนเนอร์จากไฟล์", type_code="other")
    row = db.get(Asset, uuid.UUID(a["id"]))
    assert row is not None
    row.extra = {"start_floor": 1}
    db.commit()
    hit = search(client, "สแกนเนอร์จากไฟล์")[0]
    assert hit["placed"] is False and hit["start_floor"] == 1
    assert db.scalars(select(Floor).where(Floor.level == 1)).one().id == floor1.id


def test_an_exact_match_is_found_even_behind_hundreds_that_merely_contain_the_text(
    client: TestClient, db: Session
) -> None:
    """Ranking happens before the cut (CR.2): 250 names that contain the text sort before it by name."""
    signed_in(client, db)
    db.add_all(Asset(name=f"A สาย LAN zq7 {i:03d}", type_code="other") for i in range(250))
    db.add(Asset(name="Zebra printer", type_code="printer", asset_code="ZQ7"))
    db.commit()
    hits = search(client, "zq7")
    assert hits[0]["name"] == "Zebra printer" and hits[0]["matched"] == "asset_code"
    assert len(hits) == 20


def test_search_does_not_count_the_whole_table(client: TestClient, db: Session, floor1: Floor) -> None:
    """Typing in the header search runs one query for the rows, not an extra COUNT over every match (CR.5)."""
    from sqlalchemy import event

    signed_in(client, db)
    seen: list[str] = []

    def log(_c: Any, _cur: Any, statement: str, *_a: Any) -> None:
        seen.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", log)
    try:
        search(client, "switch")
    finally:
        event.remove(engine, "before_cursor_execute", log)
    assert not [s for s in seen if s.lstrip().lower().startswith("select count(*)")]


def test_service_tag_model_and_mac_say_the_value_that_matched(client: TestClient, db: Session) -> None:
    """The result shows what was found, not the asset code (CR.3)."""
    signed_in(client, db)
    db.add(
        Asset(
            name="Dell ห้องประชุม",
            type_code="pc",
            asset_code="IT-77",
            service_tag="7QK2XY3",
            model="OptiPlex 7010",
            mac_address="aa:bb:cc:dd:ee:01",
        )
    )
    db.commit()
    for q, field, value in (
        ("7qk2", "service_tag", "7QK2XY3"),
        ("optiplex", "model", "OptiPlex 7010"),
        ("aa:bb:cc", "mac_address", "aa:bb:cc:dd:ee:01"),
        ("IT-77", "asset_code", "IT-77"),
        ("ห้องประชุม", "name", "Dell ห้องประชุม"),
    ):
        hit = search(client, q)[0]
        assert (hit["matched"], hit["matched_value"]) == (field, value), q
