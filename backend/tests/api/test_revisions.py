"""Revisions and item-by-item revert (SPEC §16.11 ก, P6.11a).

Every write to asset / placement / room / fixture / floor / monitor_check leaves a revision with the whole
row before and after, in the same transaction. Revert writes `before` back as a new revision, never
deleting history; it refuses when the row changed since (REVISION_STALE) or when it would double-book U.
"""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.models import Asset, AssetEvent, AuditLog, Floor, Revision, Room
from tests.api.test_auth import login
from tests.api.test_floors import ROOM
from tests.api.test_placement import RACK, by_name, floor1, new_asset, place, signed_in
from tests.factories import make_user

API = "/api/v1"
__all__ = ["floor1"]  # fixture


def revs(db: Session, entity: str, entity_id: Any) -> list[Revision]:
    db.expire_all()
    return list(
        db.scalars(
            select(Revision)
            .where(Revision.entity == entity, Revision.entity_id == entity_id)
            .order_by(Revision.id)
        )
    )


def listed(client: TestClient, **q: Any) -> list[dict[str, Any]]:
    r = client.get(f"{API}/revisions", params=q)
    assert r.status_code == 200, r.text
    return list(r.json()["items"])


def revert(client: TestClient, h: dict[str, str], rev_id: int) -> Any:
    return client.post(f"{API}/revisions/{rev_id}/revert", headers=h)


def test_asset_writes_leave_full_before_and_after(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, role="admin")  # restore is Admin's
    a = new_asset(client, h, name="PC บัญชี", type_code="pc", vendor="Dell")
    r = client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": a["version"], "vendor": "HP"})
    assert r.status_code == 200, r.text
    client.request("DELETE", f"{API}/assets/{a['id']}", headers=h, json={"version": 2, "reason": "เลิกใช้"})
    client.post(f"{API}/assets/{a['id']}/restore", headers=h)

    rows = revs(db, "asset", a["id"])
    assert [r.action for r in rows] == ["create", "update", "delete", "restore"]
    create, update = rows[0], rows[1]
    assert create.before is None and create.after is not None and create.after["name"] == "PC บัญชี"
    assert update.before is not None and update.after is not None
    assert (update.before["vendor"], update.after["vendor"]) == ("Dell", "HP")
    assert update.before["name"] == "PC บัญชี"  # a whole row, not only what changed
    assert "version" not in update.after  # bookkeeping columns are left out
    assert all(r.user_id is not None and r.request_id for r in rows)
    assert len({r.request_id for r in rows}) == 4  # one per request


def test_other_entities_are_recorded_too(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    room = client.post(f"{API}/rooms", headers=h, json={**ROOM, "floor_id": str(floor1.id)}).json()
    client.patch(f"{API}/rooms/{room['id']}", headers=h, json={"version": 1, "name": "ห้องประชุม A"})
    client.request("DELETE", f"{API}/rooms/{room['id']}", headers=h, json={"version": 2})
    assert [r.action for r in revs(db, "room", room["id"])] == ["create", "update", "delete"]

    sw = new_asset(client, h, name="Switch ใหม่", type_code="switch")
    assert (
        place(client, h, sw["id"], mode="floor", version=0, floor_id=str(floor1.id), x_m=1, y_m=1).status_code
        == 200
    )
    p = revs(db, "placement", sw["id"])
    assert [r.action for r in p] == ["create"] and p[0].after is not None and p[0].after["mode"] == "floor"

    chk = client.post(
        f"{API}/assets/{sw['id']}/checks", headers=h, json={"kind": "icmp", "target": "10.0.0.1"}
    )
    assert chk.status_code == 201, chk.text
    assert [r.action for r in revs(db, "monitor_check", chk.json()["id"])] == ["create"]


def test_a_refused_request_leaves_no_revision(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="A", type_code="pc")
    b = new_asset(client, h, name="B", type_code="pc")
    r = client.patch(
        f"{API}/assets/bulk",
        headers=h,
        json={
            "items": [{"id": a["id"], "version": 1}, {"id": b["id"], "version": 99}],
            "set": {"is_asset": False},
        },
    )
    assert r.status_code == 409, r.text
    assert [x.action for x in revs(db, "asset", a["id"])] == ["create"]


def test_list_filters_and_names(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="กล้องหน้าประตู", type_code="pc")
    new_asset(client, h, name="อื่น", type_code="pc")
    client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": 1, "notes": "ย้ายมาใหม่"})
    rows = listed(client, entity="asset", entity_id=a["id"])
    assert [r["action"] for r in rows] == ["update", "create"]  # newest first
    top = rows[0]
    assert top["user_name"] == "Somchai"
    assert top["label"] == "กล้องหน้าประตู"
    assert top["changed"] == ["notes"]
    assert top["revertible"] is True
    me = db.scalars(select(Asset).where(Asset.name == "อื่น")).one().created_by_id
    assert len(listed(client, user=str(me))) == 3
    assert listed(client, **{"from": "2000-01-01", "to": "2000-01-02"}) == []
    assert client.get(f"{API}/revisions", params={"entity": "users"}).status_code == 422


def test_revert_an_update(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="PC", type_code="pc", vendor="Dell")
    client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": 1, "vendor": "HP", "notes": "x"})
    upd = revs(db, "asset", a["id"])[-1]
    r = revert(client, h, upd.id)
    assert r.status_code == 200, r.text
    db.expire_all()
    back = db.get(Asset, a["id"])
    assert back is not None and (back.vendor, back.notes) == ("Dell", None)
    rows = revs(db, "asset", a["id"])
    assert [x.action for x in rows] == ["create", "update", "revert"]  # history kept, revert appended
    assert rows[-1].reverts_id == upd.id
    assert db.scalars(
        select(AssetEvent).where(AssetEvent.asset_id == back.id, AssetEvent.kind == "reverted")
    ).one()
    assert db.scalars(select(AuditLog).where(AuditLog.action == "revert")).one().row_id == str(upd.id)
    assert listed(client, entity="asset", entity_id=a["id"])[1]["reverted_by"] == rows[-1].id


def test_revert_refuses_when_changed_since(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="PC", type_code="pc", vendor="Dell")
    client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": 1, "vendor": "HP"})
    first = revs(db, "asset", a["id"])[-1]
    client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": 2, "vendor": "Lenovo"})
    r = revert(client, h, first.id)
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "REVISION_STALE"
    assert {"field": "vendor", "expected": "HP", "current": "Lenovo"} in err["details"]["diff"]
    db.expire_all()
    assert db.get(Asset, a["id"]).vendor == "Lenovo"  # type: ignore[union-attr]


def test_revert_create_is_a_soft_delete(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="ใส่ผิด", type_code="pc")
    assert revert(client, h, revs(db, "asset", a["id"])[0].id).status_code == 200
    db.expire_all()
    gone = db.get(Asset, a["id"])
    assert gone is not None and gone.deleted_at is not None  # still in the database


def test_revert_a_room_delete_brings_it_back(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    room = client.post(f"{API}/rooms", headers=h, json={**ROOM, "floor_id": str(floor1.id)}).json()
    client.request("DELETE", f"{API}/rooms/{room['id']}", headers=h, json={"version": 1})
    deleted = revs(db, "room", room["id"])[-1]
    assert revert(client, h, deleted.id).status_code == 200, "revert"
    db.expire_all()
    back = db.get(Room, room["id"])
    assert back is not None and back.name == ROOM["name"] and back.polygon == ROOM["polygon"]
    assert revert(client, h, deleted.id).json()["error"]["code"] == "REVISION_STALE"  # not twice


def test_revert_that_would_double_book_u_is_refused(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    rack = by_name(db, RACK)
    a = new_asset(client, h, name="Switch A", type_code="switch")
    b = new_asset(client, h, name="Switch B", type_code="switch")
    assert (
        place(client, h, a["id"], mode="rack_u", version=0, container_id=str(rack.id), u_start=5).status_code
        == 200
    )
    assert (
        place(client, h, a["id"], mode="rack_u", version=1, container_id=str(rack.id), u_start=3).status_code
        == 200
    )
    moved = revs(db, "placement", a["id"])[-1]
    assert (
        place(client, h, b["id"], mode="rack_u", version=0, container_id=str(rack.id), u_start=5).status_code
        == 200
    )
    r = revert(client, h, moved.id)
    assert r.status_code == 409 and r.json()["error"]["code"] == "U_SLOT_OCCUPIED"
    assert [x.action for x in revs(db, "placement", a["id"])] == ["create", "update"]  # nothing written


def test_only_revert_permission_may_revert(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="PC", type_code="pc")
    rid = revs(db, "asset", a["id"])[0].id
    make_user(db, username="op", role="it_operator")
    oh = {"X-CSRF-Token": login(client, "op")}
    assert revert(client, oh, rid).status_code == 403
    assert listed(client, entity="asset")  # but everyone may read history


def test_unknown_revision_is_404(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    assert revert(client, h, 999999).status_code == 404


def test_history_cannot_be_edited_or_deleted(client: TestClient, db: Session) -> None:
    """SPEC §16.17 Never: revisions are append-only, enforced by the database itself."""
    h = signed_in(client, db)
    new_asset(client, h, name="PC", type_code="pc")
    for sql in ("UPDATE revisions SET action = 'update'", "DELETE FROM revisions"):
        with pytest.raises(DBAPIError, match="append-only"):
            db.execute(text(sql))
        db.rollback()


def test_people_who_changed_things_for_the_user_filter(client: TestClient, db: Session) -> None:
    """Everyone may filter history by person, not only Admin (who alone can list users)."""
    h = signed_in(client, db)
    new_asset(client, h, name="PC", type_code="pc")
    make_user(db, username="quiet", role="it_operator")  # never changed anything
    r = client.get(f"{API}/revisions/people")
    assert r.status_code == 200, r.text
    assert [p["display_name"] for p in r.json()] == ["Somchai"]
    assert set(r.json()[0]) == {"id", "display_name"}
