"""SPEC §49: an IT Support / Operator may be limited to some sites (empty = every site). The server keeps
them to those sites on assets, MA, stocktake and repairs; Admin / IT System are never limited. Per-site alert
recipients."""

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.site import HQ_ID
from tests.api.test_auth import login
from tests.factories import make_user

API = "/api/v1"


def _as(
    client: TestClient, db: Session, name: str, role: str = "it_support", sites: Any = ()
) -> dict[str, str]:
    make_user(db, username=name, role=role, site_ids=list(sites))
    return {"X-CSRF-Token": login(client, name)}


def _world(client: TestClient, db: Session) -> dict[str, Any]:
    """Site B with one PC; head office with one PC; an IT System user who made them."""
    h = _as(client, db, "boss", "it_system")
    b = client.post(f"{API}/sites", headers=h, json={"code": "SC-B", "name": "ไซต์บี"}).json()
    pc_a = client.post(
        f"{API}/assets", headers=h, json={"name": "PC HQ", "type_code": "pc", "is_asset": True}
    ).json()
    body = {"name": "PC B", "type_code": "pc", "site_id": b["id"], "is_asset": True}
    pc_b = client.post(f"{API}/assets", headers=h, json=body).json()
    return {"b": b["id"], "pc_a": pc_a["id"], "pc_b": pc_b["id"]}


def test_admin_sets_a_users_sites_and_me_tells_them(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    make_user(db, username="sup", role="it_support")
    h = _as(client, db, "root", "admin")
    sup = next(u for u in client.get(f"{API}/users", headers=h).json() if u["username"] == "sup")
    assert sup["site_ids"] == []  # every site, as before
    r = client.patch(f"{API}/users/{sup['id']}", headers=h, json={"site_ids": [w["b"]]})
    assert r.status_code == 200, r.text
    assert r.json()["site_ids"] == [w["b"]]
    bad = client.patch(f"{API}/users/{sup['id']}", headers=h, json={"site_ids": [str(HQ_ID)[:-1] + "9"]})
    assert bad.status_code == 422
    login(client, "sup")
    assert client.get(f"{API}/auth/me").json()["site_ids"] == [w["b"]]


def test_assets_a_limited_user_sees_and_edits_only_their_sites(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    h = _as(client, db, "sup", sites=[w["b"]])
    names = [a["name"] for a in client.get(f"{API}/assets", headers=h).json()["items"]]
    assert names == ["PC B"]
    hits = [x["name"] for x in client.get(f"{API}/search?q=PC", headers=h).json()]
    assert "PC HQ" not in hits and "PC B" in hits
    assert client.get(f"{API}/assets/{w['pc_a']}", headers=h).status_code == 404
    assert client.get(f"{API}/assets/{w['pc_b']}", headers=h).status_code == 200
    assert client.patch(
        f"{API}/assets/{w['pc_a']}", headers=h, json={"name": "x", "version": 1}
    ).status_code in (403, 404)
    assert (
        client.patch(f"{API}/assets/{w['pc_b']}", headers=h, json={"name": "PC B2", "version": 1}).status_code
        == 200
    )
    out = {"from_site_id": w["b"], "to_site_id": str(HQ_ID), "asset_ids": [w["pc_b"]], "reason": "ย้าย"}
    moved = client.post(f"{API}/site-transfers", headers=h, json=out)
    assert moved.status_code == 403 and moved.json()["error"]["code"] == "SITE_SCOPE"
    new = client.post(f"{API}/assets", headers=h, json={"name": "SW HQ", "type_code": "switch"})
    assert new.status_code == 403  # head office is not theirs
    ok = client.post(
        f"{API}/assets", headers=h, json={"name": "SW B", "type_code": "switch", "site_id": w["b"]}
    )
    assert ok.status_code == 201, ok.text
    gone = client.request(
        "DELETE", f"{API}/assets/{w['pc_a']}", headers=h, json={"reason": "ทดสอบ", "version": 1}
    )
    assert gone.status_code in (403, 404)


def test_unlimited_users_and_unlimited_roles_see_every_site(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    for name, role, sites in (("op", "it_operator", []), ("sys", "it_system", [w["b"]])):
        h = _as(client, db, name, role, sites)
        assert {a["name"] for a in client.get(f"{API}/assets", headers=h).json()["items"]} >= {
            "PC HQ",
            "PC B",
        }
        assert client.get(f"{API}/assets/{w['pc_a']}", headers=h).status_code == 200


READS = ("status", "metrics", "links", "ports.xlsx", "checks")


def test_a_devices_details_of_other_sites_are_out_of_reach(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    h = _as(client, db, "sup", sites=[w["b"]])
    for path in READS:
        assert client.get(f"{API}/assets/{w['pc_a']}/{path}", headers=h).status_code == 404, path
        assert client.get(f"{API}/assets/{w['pc_b']}/{path}", headers=h).status_code == 200, path
    h = _as(client, db, "root", "admin")
    for path in READS:
        assert client.get(f"{API}/assets/{w['pc_a']}/{path}", headers=h).status_code == 200, path


def test_a_head_office_user_cannot_read_another_sites_devices_through_the_site_page(
    client: TestClient, db: Session
) -> None:
    """UX site check: /sites/<code> lists a site's devices through GET /assets?site=; a user limited to head
    office gets none of site B's devices from it, from the export or by id (SPEC §49.3: outside = 404)."""
    w = _world(client, db)
    h = _as(client, db, "hq-sup", sites=[str(HQ_ID)])
    by_site = client.get(f"{API}/assets", headers=h, params={"site": w["b"]}).json()
    assert by_site["items"] == [] and by_site["total"] == 0
    both = client.get(f"{API}/assets", headers=h, params={"site": str(HQ_ID)}).json()
    assert [a["name"] for a in both["items"]] == ["PC HQ"]
    assert client.get(f"{API}/assets/{w['pc_b']}", headers=h).status_code == 404
    xlsx = client.get(f"{API}/reports/assets", headers=h, params={"site": w["b"], "format": "csv"})
    assert "PC B" not in xlsx.text
