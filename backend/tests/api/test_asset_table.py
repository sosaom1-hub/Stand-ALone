"""The all-assets table API (SPEC §16.7, P6.6): search, filters, sort, pages, and bulk edits."""

import time
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app.models import Asset, AssetComment, AssetStatus, AuditLog, Department, Floor, User
from tests.api.test_placement import RACK, new_asset, place, signed_in
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets

API = "/api/v1"


@pytest.fixture
def floor1(db: Session) -> Floor:
    seed_floor1(db)
    seed_floor1_assets(db)
    return db.scalars(select(Floor).where(Floor.level == 1)).one()


def page(client: TestClient, **params: Any) -> dict[str, Any]:
    r = client.get(f"{API}/assets", params=params)
    assert r.status_code == 200, r.text
    return dict(r.json())


def names(client: TestClient, **params: Any) -> set[str]:
    return {a["name"] for a in page(client, page_size=200, **params)["items"]}


# ---- paging -------------------------------------------------------------------------------------


def test_pages_with_total_and_a_size_cap(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    for i in range(7):
        new_asset(client, h, name=f"PC-{i:02d}", type_code="pc")
    p = page(client, page_size=3, page=2, sort="name")
    assert (p["total"], p["page"], p["page_size"]) == (7, 2, 3)
    assert [a["name"] for a in p["items"]] == ["PC-03", "PC-04", "PC-05"]
    assert page(client)["page_size"] == 50  # default
    assert client.get(f"{API}/assets", params={"page_size": 201}).status_code == 422
    assert client.get(f"{API}/assets", params={"page": 0}).status_code == 422


# ---- search and filters ---------------------------------------------------------------------------


def test_search_by_name_code_serial_ip_and_hostname(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    new_asset(client, h, name="Core Switch", type_code="switch", asset_code="IT2566-01-0001")
    new_asset(client, h, name="PC บัญชี", type_code="pc", serial_no="SN-ABC-77", ip_address="10.0.5.20")
    new_asset(client, h, name="NAS", type_code="storage", hostname="nas-hq01")
    assert names(client, q="core") == {"Core Switch"}
    assert names(client, q="2566-01") == {"Core Switch"}
    assert names(client, q="abc-77") == {"PC บัญชี"}
    assert names(client, q="10.0.5") == {"PC บัญชี"}
    assert names(client, q="NAS-HQ") == {"NAS"}
    assert names(client, q="100%") == set()  # LIKE wildcards are text


def test_filters_type_is_asset_lifecycle_warranty_department(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    dep = Department(code="ACC", name="บัญชี")
    db.add(dep)
    db.commit()
    a = new_asset(client, h, name="A", type_code="pc", warranty_end="2026-01-31")
    new_asset(
        client, h, name="B", type_code="pc", is_asset=False, lifecycle="spare", warranty_end="2027-06-01"
    )
    new_asset(client, h, name="C", type_code="switch")
    db.get(Asset, uuid.UUID(a["id"])).department_id = dep.id  # type: ignore[union-attr]
    db.commit()
    assert names(client, type="pc") == {"A", "B"}
    assert names(client, is_asset="false") == {"B"}
    assert names(client, lifecycle="spare") == {"B"}
    assert names(client, warranty_before="2026-12-31") == {"A"}
    assert names(client, warranty_after="2026-12-31") == {"B"}
    assert names(client, warranty_after="2026-01-01", warranty_before="2026-12-31") == {"A"}
    assert names(client, department=str(dep.id)) == {"A"}
    row = next(x for x in page(client, q="A")["items"] if x["name"] == "A")
    assert row["department_name"] == "บัญชี"
    assert client.get(f"{API}/assets", params={"is_asset": "maybe"}).status_code == 422


def test_floor_and_room_include_what_is_inside_a_rack(client: TestClient, db: Session, floor1: Floor) -> None:
    signed_in(client, db, "it_operator")
    on_floor = names(client, floor=str(floor1.id))
    assert {"Aruba AP #1", RACK, "Cisco Switch #1", "UPS (Rack 9U)"} <= on_floor
    rack_row = next(x for x in page(client, q="Cisco Switch #1")["items"])
    assert rack_row["floor_id"] == str(floor1.id) and rack_row["floor_name"]
    assert rack_row["room_name"] == "ห้องระบบไฟ"  # the rack's room
    room_id = rack_row["room_id"]
    in_room = names(client, room=room_id)
    assert "Cisco Switch #1" in in_room and "Aruba AP #1" not in in_room


def test_waiting_items_belong_to_their_starting_floor(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="จอใหม่จากไฟล์", type_code="monitor")
    db.get(Asset, uuid.UUID(a["id"])).extra = {"start_floor": floor1.level}  # type: ignore[union-attr]
    db.commit()
    assert "จอใหม่จากไฟล์" in names(client, floor=str(floor1.id))
    row = page(client, q="จอใหม่จากไฟล์")["items"][0]
    assert row["floor_id"] is None and row["start_floor"] == floor1.level


def test_placed_filter_finds_what_still_needs_a_spot(client: TestClient, db: Session, floor1: Floor) -> None:
    """P6.15: the arrange panel's "ยังไม่ได้วาง" tab — never placed, taken off the plan, or waiting."""
    h = signed_in(client, db)
    new_asset(client, h, name="PC ยังไม่วาง", type_code="pc")
    off = new_asset(client, h, name="จอที่เอาออก", type_code="monitor")
    assert (
        place(
            client, h, off["id"], mode="floor", version=0, floor_id=str(floor1.id), x_m=3, y_m=3
        ).status_code
        == 200
    )
    v = client.get(f"{API}/assets/{off['id']}/placement").json()["version"]
    assert place(client, h, off["id"], mode="unplaced", version=v).status_code == 200
    waiting = names(client, placed="false")
    assert {"PC ยังไม่วาง", "จอที่เอาออก"} <= waiting
    assert (
        "Aruba AP #1" not in waiting and "Cisco Switch #1" not in waiting
    )  # on the floor / inside a rack on it
    placed = names(client, placed="true")
    assert "Cisco Switch #1" in placed and "PC ยังไม่วาง" not in placed
    assert names(client, placed="false", q="จอ") == {"จอที่เอาออก"}


def test_status_filter_and_comment_count(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    up = new_asset(client, h, name="up", type_code="switch")
    down = new_asset(client, h, name="down", type_code="switch")
    new_asset(client, h, name="none", type_code="switch")
    now = datetime.now(UTC)
    db.add_all(
        [
            AssetStatus(asset_id=uuid.UUID(up["id"]), status="ok", last_check_at=now),
            AssetStatus(asset_id=uuid.UUID(down["id"]), status="down", last_check_at=now),
        ]
    )
    me = db.scalars(select(User)).first()
    assert me is not None
    db.add_all(
        [
            AssetComment(asset_id=uuid.UUID(down["id"]), author_id=me.id, body="x"),
            AssetComment(asset_id=uuid.UUID(down["id"]), author_id=me.id, body="y", deleted_at=now),
        ]
    )
    db.commit()
    assert names(client, status="down") == {"down"}
    assert names(client, status="unmonitored") == {"none"}
    rows = {x["name"]: x for x in page(client)["items"]}
    assert (rows["down"]["status"], rows["none"]["status"]) == ("down", None)
    assert (rows["down"]["comment_count"], rows["up"]["comment_count"]) == (1, 0)  # deleted ones don't count
    assert client.get(f"{API}/assets", params={"status": "bad"}).status_code == 422


def test_sort_by_field_up_or_down(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    new_asset(client, h, name="b", type_code="pc", warranty_end="2027-01-01")
    new_asset(client, h, name="a", type_code="pc", warranty_end="2028-01-01")
    new_asset(client, h, name="c", type_code="pc")
    assert [x["name"] for x in page(client, sort="-name")["items"]] == ["c", "b", "a"]
    assert [x["name"] for x in page(client, sort="warranty_end")["items"]] == ["b", "a", "c"]  # empty last
    assert client.get(f"{API}/assets", params={"sort": "password_hash"}).status_code == 422


# ---- bulk ----------------------------------------------------------------------------------------


def bulk(client: TestClient, h: dict[str, str], items: list[dict[str, Any]], **set_: Any) -> Any:
    return client.patch(f"{API}/assets/bulk", headers=h, json={"items": items, "set": set_})


def test_bulk_sets_fields_on_many_in_one_go_with_history(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a, b = (new_asset(client, h, name=n, type_code="pc") for n in ("a", "b"))
    r = bulk(
        client,
        h,
        [{"id": a["id"], "version": a["version"]}, {"id": b["id"], "version": b["version"]}],
        is_asset=False,
        lifecycle="spare",
    )
    assert r.status_code == 200, r.text
    assert {x["name"]: (x["is_asset"], x["lifecycle"]) for x in r.json()["items"]} == {
        "a": (False, "spare"),
        "b": (False, "spare"),
    }
    for x in (a, b):
        kinds = {e["kind"] for e in client.get(f"{API}/assets/{x['id']}/events").json()}
        assert {"asset_flag_changed", "lifecycle_changed"} <= kinds
    assert len(db.scalars(select(AuditLog).where(AuditLog.action == "asset_flag_changed")).all()) == 2


def test_bulk_is_all_or_nothing(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a, b = (new_asset(client, h, name=n, type_code="pc") for n in ("a", "b"))
    r = bulk(
        client,
        h,
        [{"id": a["id"], "version": a["version"]}, {"id": b["id"], "version": b["version"] + 5}],
        lifecycle="in_repair",
    )
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "VERSION_CONFLICT" and err["details"]["ids"] == [b["id"]]
    db.expire_all()
    assert db.get(Asset, uuid.UUID(a["id"])).lifecycle == "in_use"  # type: ignore[union-attr]


def test_bulk_limits(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="a", type_code="pc")
    one = [{"id": a["id"], "version": a["version"]}]
    assert bulk(client, h, one).status_code == 422  # nothing to set
    assert bulk(client, h, one, name="x").status_code == 422  # only the bulk fields
    assert bulk(client, h, one * 2, lifecycle="spare").status_code == 422  # same row twice
    many = [{"id": str(uuid.uuid4()), "version": 1} for _ in range(201)]
    assert bulk(client, h, many, lifecycle="spare").status_code == 422
    r = bulk(client, h, [{"id": str(uuid.uuid4()), "version": 1}], lifecycle="spare")
    assert r.status_code == 404
    r = bulk(client, h, one, department_id=str(uuid.uuid4()))
    assert r.status_code == 422 and r.json()["error"]["code"] == "UNKNOWN_DEPARTMENT"


def test_bulk_needs_edit_rights(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_operator")
    r = bulk(client, h, [{"id": str(uuid.uuid4()), "version": 1}], lifecycle="spare")
    assert r.status_code == 403


# ---- speed ---------------------------------------------------------------------------------------


def test_answers_under_300ms_at_5000_assets(client: TestClient, db: Session) -> None:
    signed_in(client, db, "it_operator")
    db.execute(
        insert(Asset),
        [
            {
                "id": uuid.uuid4(),
                "name": f"เครื่อง {i:05d}",
                "type_code": "pc" if i % 3 else "switch",
                "serial_no": f"SN{i:06d}",
                "ip_address": f"10.{i // 250}.{i % 250}.1",
                "lifecycle": "in_use",
                "is_asset": i % 7 != 0,
                "extra": {},
            }
            for i in range(5000)
        ],
    )
    db.commit()
    db.execute(select(1))
    page(client, q="warm-up")
    for params in (
        {"q": "04999"},
        {"type": "pc", "sort": "-name", "page": 40},
        {"is_asset": "false", "q": "เครื่อง"},
    ):
        t = time.perf_counter()
        p = page(client, **params)
        ms = (time.perf_counter() - t) * 1000
        assert p["total"] > 0
        assert ms < 300, (params, ms)


# ---- add form support (P6.7) ---------------------------------------------------------------------


def test_departments_are_listed_for_pickers(client: TestClient, db: Session) -> None:
    db.add_all([Department(code="IT", name="ไอที"), Department(code="ACC", name="บัญชี")])
    db.commit()
    signed_in(client, db, "it_operator")
    r = client.get(f"{API}/departments")
    assert r.status_code == 200
    assert [d["code"] for d in r.json()] == ["ACC", "IT"]


def test_new_asset_can_wait_on_a_floor(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="จอใหม่", type_code="monitor", start_floor_id=str(floor1.id))
    row = page(client, q="จอใหม่")["items"][0]
    assert row["start_floor"] == floor1.level and row["id"] == a["id"]
    r = client.post(
        f"{API}/assets", headers=h, json={"name": "x", "type_code": "pc", "start_floor_id": str(uuid.uuid4())}
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "UNKNOWN_FLOOR"
