"""Asset meta (SPEC §16.5, P6.3): is_asset, who added / last changed, and comments."""

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog, User
from tests.api.test_assets import create
from tests.api.test_auth import login
from tests.factories import make_user

API = "/api/v1"


def as_(client: TestClient, db: Session, username: str, role: str) -> dict[str, str]:
    """Sign in as a (new) user; the client keeps one session at a time."""
    client.cookies.clear()
    if db.scalar(select(User).where(User.username == username)) is None:
        make_user(db, username=username, role=role)
    return {"X-CSRF-Token": login(client, username)}


# --- is_asset: "เป็นทรัพย์สิน / ไม่เป็นทรัพย์สิน" (SPEC §16.5, updated 2026-11-11) ---------------------------


def test_is_asset_defaults_true_and_a_change_is_its_own_event(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    a = create(client, h)
    assert a["is_asset"] is True
    r = client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": a["version"], "is_asset": False})
    assert r.status_code == 200, r.text
    assert r.json()["is_asset"] is False
    ev = client.get(f"{API}/assets/{a['id']}/events", headers=h).json()
    assert ev[0]["kind"] == "asset_flag_changed"
    assert (ev[0]["before"], ev[0]["after"]) == ({"is_asset": True}, {"is_asset": False})
    assert db.scalars(select(AuditLog).where(AuditLog.action == "asset_flag_changed")).one()


def test_is_asset_with_other_fields_writes_both_events(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    a = create(client, h)
    r = client.patch(
        f"{API}/assets/{a['id']}",
        headers=h,
        json={"version": a["version"], "is_asset": False, "vendor": "HP"},
    )
    assert r.status_code == 200, r.text
    kinds = [e["kind"] for e in client.get(f"{API}/assets/{a['id']}/events", headers=h).json()]
    assert sorted(kinds[:2]) == ["asset_flag_changed", "updated"]
    assert kinds[2] == "created"


def test_is_asset_has_nothing_to_do_with_the_code(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    r = client.post(f"{API}/assets", headers=h, json={"name": "x", "type_code": "pc", "is_asset": "maybe"})
    assert r.status_code == 422
    a = create(client, h, is_asset=False)  # has an asset code, still not an asset
    assert a["is_asset"] is False and a["asset_code"]
    b = create(client, h, asset_code=None, serial_no="NOCODE1")
    assert b["is_asset"] is True and b["asset_code"] is None


# --- who added / last changed -----------------------------------------------------------------------


def test_asset_says_who_added_it_and_who_changed_it_last(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    a = create(client, h)
    assert a["created_by_name"] == "Somchai"
    assert a["updated_by_name"] == "Somchai"
    assert a["created_at"] and a["updated_at"]
    h2 = as_(client, db, "somsri", "it_system")
    r = client.patch(f"{API}/assets/{a['id']}", headers=h2, json={"version": a["version"], "vendor": "Dell"})
    assert (r.json()["created_by_name"], r.json()["updated_by_name"]) == ("Somchai", "Somsri")


# --- comments ---------------------------------------------------------------------------------------


def comment(client: TestClient, h: dict[str, str], asset_id: str, body: str) -> Any:
    return client.post(f"{API}/assets/{asset_id}/comments", headers=h, json={"body": body})


def test_anyone_signed_in_can_comment_and_read_newest_first(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    a = create(client, h)
    assert comment(client, h, a["id"], "  เปลี่ยนสาย LAN แล้ว  ").status_code == 201
    h2 = as_(client, db, "op1", "it_operator")
    r = comment(client, h2, a["id"], "<script>alert(1)</script> ไฟกะพริบ")
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["body"] == "<script>alert(1)</script> ไฟกะพริบ"  # stored as plain text, as typed
    assert c["author"]["display_name"] == "Op1"
    rows = client.get(f"{API}/assets/{a['id']}/comments", headers=h2).json()
    assert [x["body"] for x in rows] == ["<script>alert(1)</script> ไฟกะพริบ", "เปลี่ยนสาย LAN แล้ว"]
    assert db.scalars(select(AuditLog).where(AuditLog.table_name == "asset_comments")).all()


def test_comment_length_and_target(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    a = create(client, h)
    assert comment(client, h, a["id"], "   ").status_code == 422
    assert comment(client, h, a["id"], "ก" * 2001).status_code == 422
    assert comment(client, h, a["id"], "ก" * 2000).status_code == 201
    r = comment(client, h, "00000000-0000-0000-0000-000000000000", "hi")
    assert r.status_code == 404


def test_only_the_author_edits(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    a = create(client, h)
    cid = comment(client, h, a["id"], "ตัวแรก").json()["id"]
    r = client.patch(f"{API}/comments/{cid}", headers=h, json={"body": "แก้แล้ว"})
    assert r.status_code == 200 and r.json()["body"] == "แก้แล้ว" and r.json()["edited_at"]
    h_admin = as_(client, db, "boss", "admin")
    r = client.patch(f"{API}/comments/{cid}", headers=h_admin, json={"body": "admin แก้"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "NOT_AUTHOR"


def test_delete_is_soft_by_author_or_moderator(client: TestClient, db: Session) -> None:
    h = as_(client, db, "somchai", "it_support")
    a = create(client, h)
    mine = comment(client, h, a["id"], "ของผม").json()["id"]
    theirs = comment(client, h, a["id"], "อีกอัน").json()["id"]
    assert client.delete(f"{API}/comments/{mine}", headers=h).status_code == 204
    h_other = as_(client, db, "somsri", "it_system")
    r = client.delete(f"{API}/comments/{theirs}", headers=h_other)
    assert r.status_code == 403 and r.json()["error"]["code"] == "NOT_AUTHOR"
    h_admin = as_(client, db, "boss", "admin")
    assert client.delete(f"{API}/comments/{theirs}", headers=h_admin).status_code == 204
    rows = client.get(f"{API}/assets/{a['id']}/comments", headers=h_admin).json()
    assert len(rows) == 2  # still listed, text hidden
    assert all(x["deleted_at"] and x["body"] is None for x in rows)
    assert {x["deleted_by_name"] for x in rows} == {"Somchai", "Boss"}
    assert client.patch(f"{API}/comments/{mine}", headers=h_admin, json={"body": "x"}).status_code in (
        403,
        409,
    )
    assert client.delete(f"{API}/comments/{mine}", headers=h_admin).status_code == 409
