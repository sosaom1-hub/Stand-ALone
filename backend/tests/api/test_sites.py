"""SPEC §38 sites (ST.1): head office is site #1, the register, closing and reopening, one site per device."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session

from app.models import AuditLog, Building, Floor
from app.models.site import HQ_ID
from app.services import site_transfers
from tests.api.test_placement import RACK, by_name, floor1, new_asset, place, signed_in

__all__ = ["floor1"]  # the fixture, used by name

API = "/api/v1"
RAYONG = {
    "code": "ry01",
    "name": "ไซต์ระยอง",
    "kind": "construction",
    "province_code": "21",
    "lat": 12.68,
    "lon": 101.27,
    "contact_name": "คุณสมศักดิ์",
    "contact_phone": "081-234-5678",
    "opened_on": "2026-01-15",
}


def add_site(client: TestClient, h: dict[str, str], **over: Any) -> dict[str, Any]:
    r = client.post(f"{API}/sites", headers=h, json={**RAYONG, **over})
    assert r.status_code == 201, r.text
    return dict(r.json())


def err(r: Any) -> str:
    return str(r.json()["error"]["code"])


def test_head_office_is_site_one_and_owns_every_device(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="PC", type_code="pc")
    new_asset(client, h, name="Mouse", type_code="pc", is_asset=False)
    assert a["site_id"] == str(HQ_ID)
    sites = client.get(f"{API}/sites").json()
    assert [(s["code"], s["kind"], s["devices"], s["assets"]) for s in sites] == [("HQ", "hq", 2, 1)]


def test_add_a_site_with_its_contact_phone_sealed(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = add_site(client, h)
    assert s["code"] == "RY01" and s["contact_phone"] == "081-234-5678" and s["status"] == "active"
    stored = db.execute(text("SELECT contact_phone FROM sites WHERE code = 'RY01'")).scalar_one()
    assert stored.startswith("enc:") and "5678" not in stored
    logged = db.scalars(select(AuditLog).where(AuditLog.action == "site_create")).one()
    assert "5678" not in str(logged.diff)
    assert client.get(f"{API}/sites/{s['id']}").json()["name"] == "ไซต์ระยอง"


def test_who_may_add_and_what_is_refused(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support", username="sup")
    assert client.post(f"{API}/sites", headers=h, json=RAYONG).status_code == 403
    h = signed_in(client, db, "it_system", username="sys")
    add_site(client, h)
    assert err(client.post(f"{API}/sites", headers=h, json=RAYONG)) == "DUPLICATE_CODE"
    bad = (
        {"province_code": "99"},  # no such province
        {"lat": 12.7, "lon": None},  # half a point
        {"kind": "hq"},  # only one head office
    )
    for over in bad:
        r = client.post(f"{API}/sites", headers=h, json={**RAYONG, "code": "X1", **over})
        assert r.status_code == 422


def test_edit_with_version_and_head_office_keeps_its_kind(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = add_site(client, h)
    r = client.patch(f"{API}/sites/{s['id']}", headers=h, json={"version": s["version"], "name": "ระยอง 2"})
    assert r.status_code == 200 and r.json()["name"] == "ระยอง 2"
    stale = client.patch(f"{API}/sites/{s['id']}", headers=h, json={"version": s["version"], "name": "x"})
    assert stale.status_code == 409
    hq = client.get(f"{API}/sites/{HQ_ID}").json()
    r = client.patch(f"{API}/sites/{HQ_ID}", headers=h, json={"version": hq["version"], "kind": "branch"})
    assert err(r) == "ONE_HQ"
    r = client.patch(f"{API}/sites/{HQ_ID}", headers=h, json={"version": hq["version"], "address": "กรุงเทพฯ"})
    assert r.status_code == 200 and r.json()["kind"] == "hq"


def test_close_only_when_nothing_in_use_is_left_then_read_only(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = add_site(client, h)
    hq = client.get(f"{API}/sites/{HQ_ID}").json()
    body = {"closed_on": "2026-11-30", "reason": "งานเสร็จ"}
    assert err(client.post(f"{API}/sites/{HQ_ID}/close", headers=h, json={**body, "version": 1})) == (
        "CANNOT_CLOSE_HQ"
    )
    assert hq["status"] == "active"
    a = new_asset(client, h, name="NB ไซต์", type_code="pc", site_id=s["id"])
    r = client.post(f"{API}/sites/{s['id']}/close", headers=h, json={**body, "version": s["version"]})
    assert err(r) == "SITE_HAS_ASSETS" and r.json()["error"]["details"] == {"count": 1}
    retire = {"version": a["version"], "lifecycle": "retired"}
    r = client.patch(f"{API}/assets/{a['id']}", headers=h, json=retire)
    assert r.status_code == 200, r.text
    too_early = {**body, "closed_on": "2025-01-01", "version": s["version"]}
    early = client.post(f"{API}/sites/{s['id']}/close", headers=h, json=too_early)
    assert err(early) == "BAD_DATES"
    r = client.post(f"{API}/sites/{s['id']}/close", headers=h, json={**body, "version": s["version"]})
    assert r.status_code == 200 and r.json()["status"] == "closed" and r.json()["closed_on"] == "2026-11-30"
    closed = r.json()
    r = client.patch(f"{API}/sites/{s['id']}", headers=h, json={"version": closed["version"], "name": "x"})
    assert err(r) == "SITE_CLOSED"
    r = client.post(f"{API}/assets", headers=h, json={"name": "ใหม่", "type_code": "pc", "site_id": s["id"]})
    assert err(r) == "SITE_CLOSED"
    assert [x["code"] for x in client.get(f"{API}/sites?status=closed").json()] == ["RY01"]
    # a closed site is never deleted: its device is still there and still counted
    assert client.get(f"{API}/sites/{s['id']}").json()["devices"] == 1


def test_only_admin_reopens(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = add_site(client, h)
    s = client.post(
        f"{API}/sites/{s['id']}/close",
        headers=h,
        json={"version": s["version"], "closed_on": "2026-11-30", "reason": "งานเสร็จ"},
    ).json()
    r = client.post(f"{API}/sites/{s['id']}/reopen", headers=h, json={"version": s["version"]})
    assert r.status_code == 403
    h = signed_in(client, db, "admin", username="boss")
    r = client.post(f"{API}/sites/{s['id']}/reopen", headers=h, json={"version": s["version"]})
    assert r.status_code == 200 and r.json()["status"] == "active" and r.json()["closed_on"] is None
    assert [a.action for a in db.scalars(select(AuditLog).where(AuditLog.table_name == "sites"))] == [
        "site_create",
        "site_close",
        "site_reopen",
    ]


def test_a_device_sits_only_on_floors_and_racks_of_its_own_site(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    s = add_site(client, h)
    away = new_asset(client, h, name="Switch ไซต์", type_code="switch", site_id=s["id"])
    r = place(client, h, away["id"], mode="floor", version=0, floor_id=str(floor1.id), x_m=1, y_m=1)
    assert r.status_code == 422 and err(r) == "OTHER_SITE"
    r = place(client, h, away["id"], mode="container", version=0, container_id=str(by_name(db, RACK).id))
    assert err(r) == "OTHER_SITE"
    waiting = {"name": "x", "type_code": "pc", "site_id": s["id"], "start_floor_id": str(floor1.id)}
    r = client.post(f"{API}/assets", headers=h, json=waiting)
    assert err(r) == "OTHER_SITE"
    # a floor of the site's own building takes it
    b = Building(code="RY-B1", name="อาคารไซต์", site_id=s["id"])
    db.add(b)
    db.flush()
    f = Floor(building_id=b.id, level=1, name="ชั้น 1", width_m=10, depth_m=10)
    db.add(f)
    db.commit()
    r = place(client, h, away["id"], mode="floor", version=0, floor_id=str(f.id), x_m=1, y_m=1)
    assert r.status_code == 200, r.text
    assert db.get(Building, floor1.building_id).site_id == HQ_ID  # type: ignore[union-attr]


def test_the_table_search_and_register_filter_by_site(client: TestClient, db: Session) -> None:
    """ST.3: GET /assets?site=, the header search names a site other than head office, the register report."""
    h = signed_in(client, db)
    s = add_site(client, h)
    new_asset(client, h, name="PC สำนักงาน", type_code="pc")
    new_asset(client, h, name="PC ไซต์", type_code="pc", site_id=s["id"])
    names = [r["name"] for r in client.get(f"{API}/assets?site={s['id']}").json()["items"]]
    assert names == ["PC ไซต์"]
    assert client.get(f"{API}/assets?site={HQ_ID}").json()["total"] == 1
    hits = {x["name"]: x["site_name"] for x in client.get(f"{API}/search?q=PC").json()}
    assert hits == {"PC สำนักงาน": None, "PC ไซต์": "ไซต์ระยอง"}
    r = client.get(f"{API}/reports/assets", params={"format": "csv", "site": s["id"]})
    assert r.status_code == 200, r.text
    body = r.content.decode("utf-8-sig")
    assert "PC ไซต์" in body and "PC สำนักงาน" not in body


def test_a_transfer_slip_moves_devices_and_is_listed_per_site(client: TestClient, db: Session) -> None:
    """ST.4: IT Support and up write slips; anyone reads them; the device's site changes with it."""
    h = signed_in(client, db)
    s = add_site(client, h)
    pc = new_asset(client, h, name="PC โอน", type_code="pc")
    body = {"from_site_id": str(HQ_ID), "to_site_id": s["id"], "asset_ids": [pc["id"]], "reason": "เปิดไซต์"}
    op = signed_in(client, db, "it_operator", username="op")
    assert client.post(f"{API}/site-transfers", headers=op, json=body).status_code == 403
    h = signed_in(client, db, "it_support", username="sup")
    r = client.post(f"{API}/site-transfers", headers=h, json=body)
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["no"].startswith("TR-25") and [i["asset_id"] for i in t["items"]] == [pc["id"]]
    assert client.get(f"{API}/assets/{pc['id']}").json()["site_id"] == s["id"]
    listed = client.get(f"{API}/site-transfers", params={"site": s["id"]}).json()["items"]
    assert [x["no"] for x in listed] == [t["no"]]
    assert client.get(f"{API}/site-transfers/{t['id']}").json()["reason"] == "เปิดไซต์"
    again = client.post(f"{API}/site-transfers", headers=h, json=body)  # it is not at head office any more
    assert again.status_code == 422 and err(again) == "OTHER_SITE"


def test_closing_a_site_can_move_everything_left_on_one_slip(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = add_site(client, h)
    for n in ("PC ไซต์", "Switch ไซต์"):
        new_asset(client, h, name=n, type_code="pc", site_id=s["id"])
    body = {
        "version": s["version"],
        "closed_on": "2026-11-25",
        "reason": "งานเสร็จ",
        "transfer_to_site_id": str(HQ_ID),
    }
    r = client.post(f"{API}/sites/{s['id']}/close", headers=h, json=body)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "closed" and r.json()["devices"] == 0
    (t,) = client.get(f"{API}/site-transfers", params={"site": s["id"]}).json()["items"]
    assert t["reason"] == "จบไซต์: งานเสร็จ" and t["to_site_id"] == str(HQ_ID)


def test_a_refused_close_moves_nothing(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = add_site(client, h)  # opened 2026-01-15
    pc = new_asset(client, h, name="PC ไซต์", type_code="pc", site_id=s["id"])
    body = {
        "version": s["version"],
        "closed_on": "2025-12-31",
        "reason": "งานเสร็จ",
        "transfer_to_site_id": str(HQ_ID),
    }
    assert err(client.post(f"{API}/sites/{s['id']}/close", headers=h, json=body)) == "BAD_DATES"
    assert client.get(f"{API}/assets/{pc['id']}").json()["site_id"] == s["id"]
    assert client.get(f"{API}/site-transfers").json()["items"] == []


def test_each_site_counts_its_devices_down_and_to_watch(client: TestClient, db: Session) -> None:
    """Map pin colours (§38): ขัดข้อง / เฝ้าระวัง per site, the home page's rule (a stale check = no data)."""
    import uuid
    from datetime import UTC, datetime, timedelta

    from app.models import AssetStatus
    from tests.api.test_status import add_check

    h = signed_in(client, db)
    s = add_site(client, h)
    now = datetime.now(UTC)
    for i, (name, site, st, seen) in enumerate(
        (
            ("down-hq", None, "down", now),
            ("down-ry", s["id"], "down", now),
            ("warn-ry", s["id"], "warn", now),
            ("stale-ry", s["id"], "down", now - timedelta(hours=1)),  # an hour old on a 60 s check: no data
        )
    ):
        a = new_asset(
            client,
            h,
            name=name,
            type_code="pc",
            ip_address=f"10.9.1.{i + 1}",  # one ping per target: each device its own address
            **({"site_id": site} if site else {}),
        )
        add_check(client, h, a["id"], interval_s=60)
        db.merge(
            AssetStatus(asset_id=uuid.UUID(a["id"]), status=st, since=now, last_check_at=seen, reason="")
        )
    db.commit()
    by = {x["code"]: (x["down"], x["warn"]) for x in client.get(f"{API}/sites").json()}
    assert by == {"HQ": (1, 0), "RY01": (1, 1)}
    assert client.get(f"{API}/sites/{s['id']}").json()["down"] == 1


def test_the_contact_phone_is_hidden_from_an_operator(client: TestClient, db: Session) -> None:
    """Like an employee's phone (SPEC §39, PDPA): IT Support and up see it, IT Operator gets null."""
    h = signed_in(client, db)
    s = add_site(client, h)
    for role, name in (("it_support", "sup"), ("it_operator", "op")):
        signed_in(client, db, role, username=name)  # the client is now this user
        listed = next(x for x in client.get(f"{API}/sites").json() if x["id"] == s["id"])
        one = client.get(f"{API}/sites/{s['id']}").json()
        want = "081-234-5678" if role == "it_support" else None
        assert listed["contact_phone"] == want and one["contact_phone"] == want, role
        assert one["contact_name"] == "คุณสมศักดิ์"  # the name is not the private part


def test_a_transfer_racing_another_edit_of_its_device_is_409_not_500(
    client: TestClient, db: Session, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """QA (q-qa-backend): two writers on one version - the loser gets VERSION_CONFLICT, not INTERNAL_ERROR."""
    h = signed_in(client, db)
    s = add_site(client, h)
    pc = new_asset(client, h, name="PC แข่ง", type_code="pc")
    real = site_transfers.next_no

    def racing(*a: Any, **k: Any) -> str:  # another session moves the device in between
        with engine.begin() as c:
            c.execute(text("UPDATE assets SET version = version + 1 WHERE id = :i"), {"i": pc["id"]})
        return real(*a, **k)

    monkeypatch.setattr(site_transfers, "next_no", racing)
    body = {"from_site_id": str(HQ_ID), "to_site_id": s["id"], "asset_ids": [pc["id"]]}
    r = client.post(f"{API}/site-transfers", headers=h, json=body)
    assert r.status_code == 409, r.text
    assert r.json()["error"]["code"] == "VERSION_CONFLICT"
