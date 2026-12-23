"""SPEC §18.4/18.5: two-line labels above racks, edited in the rack panel (asset.edit)."""

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Asset, AuditLog, Fixture, Floor
from tests.api.test_checks import signed_in
from tests.seeds import server_room as sr
from tests.seeds.floor2 import seed_floor2

API = "/api/v1"


def rack_id(db: Session, html_id: str = "R1") -> str:
    a = db.scalars(select(Asset).where(Asset.extra["html_id"].astext == html_id)).one()
    return str(a.id)


def test_the_floor_carries_each_racks_label(client: TestClient, db: Session) -> None:
    seed_floor2(db)
    sr.seed_server_room(db)
    h = signed_in(client, db, "it_operator")
    f = db.scalars(select(Floor).where(Floor.level == 2)).one()
    d = client.get(f"{API}/floors/{f.id}", headers=h).json()
    assert d["rack_labels"][rack_id(db)] == {"title": "Main Server Rack", "subtitle": "ตู้ Rack เซิร์ฟเวอร์หลัก"}
    assert len(d["rack_labels"]) == 4


def test_it_system_edits_a_label_and_it_is_audited(client: TestClient, db: Session) -> None:
    seed_floor2(db)
    sr.seed_server_room(db)
    h = signed_in(client, db, "it_system")
    rid = rack_id(db, "R2")
    r = client.patch(
        f"{API}/racks/{rid}/label", headers=h, json={"title": "  Network Rack A ", "subtitle": ""}
    )
    assert r.status_code == 200, r.text
    assert (r.json()["title"], r.json()["subtitle"]) == ("Network Rack A", None)  # trimmed; empty = no line
    log = db.scalars(select(AuditLog).where(AuditLog.action == "rack_label")).one()
    assert log.diff == {
        "before": {"title": "Network Rack", "subtitle": "ตู้ Rack เครือข่ายและไฟเบอร์"},
        "after": {"title": "Network Rack A", "subtitle": None},
    }


def test_labels_are_short_and_need_asset_edit(client: TestClient, db: Session) -> None:
    seed_floor2(db)
    sr.seed_server_room(db)
    rid = rack_id(db)
    h = signed_in(client, db, "it_operator", username="viewer")
    assert client.patch(f"{API}/racks/{rid}/label", headers=h, json={"title": "x"}).status_code == 403
    h = signed_in(client, db, "it_system", username="editor")
    assert client.patch(f"{API}/racks/{rid}/label", headers=h, json={"title": "x" * 81}).status_code == 422
    # not a rack
    other = str(db.scalars(select(Asset).where(Asset.extra["html_id"].astext == "fgt")).one().id)
    assert client.patch(f"{API}/racks/{other}/label", headers=h, json={"title": "x"}).status_code == 404


def test_the_room_has_an_entrance_sign_once(db: Session) -> None:
    seed_floor2(db)
    sr.seed_server_room(db)
    sr.seed_server_room(db)
    f = db.scalars(select(Floor).where(Floor.level == 2)).one()
    signs = [
        x
        for x in db.scalars(select(Fixture).where(Fixture.floor_id == f.id, Fixture.kind == "label"))
        if x.props.get("text") == "ทางเข้าห้อง Server"
    ]
    assert len(signs) == 1 and signs[0].props["sub"] == "Server Room Entrance"
