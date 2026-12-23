"""SPEC §49 gaps: site transfers, racks, asset-side reads, reports, repair files/summary, stocktake detail."""

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.site import HQ_ID
from tests.api.test_site_scope import _as, _world

API = "/api/v1"


def test_site_transfers_need_both_ends_in_the_users_sites(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    h = _as(client, db, "boss5", "it_system")
    c = client.post(f"{API}/sites", headers=h, json={"code": "SC-C", "name": "ไซต์ซี"}).json()
    body = {"name": "PC C", "type_code": "pc", "site_id": c["id"], "is_asset": True}
    pc_c = client.post(f"{API}/assets", headers=h, json=body).json()
    hq_b = client.post(
        f"{API}/site-transfers",
        headers=h,
        json={"from_site_id": str(HQ_ID), "to_site_id": w["b"], "asset_ids": [w["pc_a"]], "reason": "ย้าย"},
    )
    assert hq_b.status_code == 201, hq_b.text
    b_c = client.post(
        f"{API}/site-transfers",
        headers=h,
        json={"from_site_id": c["id"], "to_site_id": w["b"], "asset_ids": [pc_c["id"]], "reason": "ย้าย"},
    ).json()
    h = _as(client, db, "sup", sites=[w["b"], c["id"]])
    t = hq_b.json()["id"]
    assert [x["id"] for x in client.get(f"{API}/site-transfers", headers=h).json()["items"]] == [b_c["id"]]
    assert client.get(f"{API}/site-transfers?site={HQ_ID}", headers=h).status_code == 404
    assert client.get(f"{API}/site-transfers/{t}", headers=h).status_code == 404
    assert client.get(f"{API}/site-transfers/{t}/slip.pdf", headers=h).status_code == 404
    r = client.post(f"{API}/site-transfers/{t}/cancel", headers=h, json={"reason": "ทดสอบ"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "SITE_SCOPE"
    assert client.get(f"{API}/site-transfers/{b_c['id']}", headers=h).status_code == 200
    assert client.get(f"{API}/site-transfers/{b_c['id']}/slip.pdf", headers=h).status_code == 200


def test_racks_and_asset_side_reads_follow_the_assets_site(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    h = _as(client, db, "boss6", "it_system")
    body = {"name": "RACK B", "type_code": "rack", "site_id": w["b"]}
    rb = client.post(f"{API}/assets", headers=h, json=body)
    ra = client.post(f"{API}/assets", headers=h, json={"name": "RACK A", "type_code": "rack"})
    assert rb.status_code == 201 and ra.status_code == 201, (rb.text, ra.text)
    rb, ra = rb.json(), ra.json()
    h = _as(client, db, "sup", sites=[w["b"]])
    assert client.get(f"{API}/racks/{ra['id']}", headers=h).status_code == 404
    assert client.get(f"{API}/racks/{rb['id']}", headers=h).status_code != 404
    for url, body in (
        (f"{API}/racks/{ra['id']}", {"u_capacity": 10}),
        (f"{API}/racks/{ra['id']}/label", {"title": "x", "subtitle": ""}),
    ):
        r = client.patch(url, headers=h, json=body)
        assert r.status_code == 403 and r.json()["error"]["code"] == "SITE_SCOPE", url
    swap = {"a": w["pc_a"], "a_version": 1, "b": w["pc_b"], "b_version": 1}
    r = client.post(f"{API}/racks/{ra['id']}/swap", headers=h, json=swap)
    assert r.status_code == 403 and r.json()["error"]["code"] == "SITE_SCOPE"
    assert client.get(f"{API}/assets/{w['pc_a']}/placement", headers=h).status_code == 404
    assert client.get(f"{API}/assets/{w['pc_b']}/placement", headers=h).status_code == 200
    assert client.get(f"{API}/assets/{w['pc_a']}/comments", headers=h).status_code == 404
    assert client.post(f"{API}/assets/{w['pc_a']}/comments", headers=h, json={"body": "x"}).status_code == 404
    assert client.get(f"{API}/assets/{w['pc_b']}/comments", headers=h).status_code == 200
    assert client.get(f"{API}/labels?ids={w['pc_a']}", headers=h).status_code == 404
    assert client.get(f"{API}/labels?ids={w['pc_b']}", headers=h).status_code == 200
    rev = f"{API}/revisions?entity=asset&entity_id="
    assert client.get(rev + w["pc_a"], headers=h).status_code == 404
    assert client.get(rev + w["pc_b"], headers=h).status_code == 200


def test_reports_are_cut_to_the_users_sites(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    h = _as(client, db, "boss7", "it_system")
    for name, site in (("BOX HQ", None), ("BOX B", w["b"])):
        body = {"name": name, "type_code": "pc", "is_asset": False, **({"site_id": site} if site else {})}
        assert client.post(f"{API}/assets", headers=h, json=body).status_code == 201
    every = client.get(f"{API}/reports/changes?format=csv", headers=h).content.decode("utf-8-sig")
    assert "BOX HQ" in every
    h = _as(client, db, "sup", sites=[w["b"]])
    for kind in ("not_asset", "changes"):
        csv = client.get(f"{API}/reports/{kind}?format=csv", headers=h).content.decode("utf-8-sig")
        assert "BOX B" in csv and "BOX HQ" not in csv, kind
    csv = client.get(f"{API}/reports/by_status?format=csv", headers=h).content.decode("utf-8-sig")
    assert csv.replace("\r", "").splitlines()[-1].endswith(",2")  # PC B + BOX B; not the two at head office


def test_a_site_outside_the_users_scope_shows_no_counts(client: TestClient, db: Session) -> None:
    """UX.57: sup kept to site B sees head office listed, but not how many devices it holds."""
    w = _world(client, db)
    boss = _as(client, db, "boss8", "it_system")
    full = client.get(f"{API}/sites/{HQ_ID}", headers=boss).json()
    assert full["devices"] >= 1 and full["in_scope"] is True
    h = _as(client, db, "sup", sites=[w["b"]])
    sites = {x["id"]: x for x in client.get(f"{API}/sites", headers=h).json()}
    hq, b = sites[str(HQ_ID)], sites[w["b"]]
    assert (hq["in_scope"], hq["devices"], hq["assets"], hq["down"], hq["warn"]) == (False, 0, 0, 0, 0)
    assert (b["in_scope"], b["devices"], b["assets"]) == (True, 1, 1)
    one = client.get(f"{API}/sites/{HQ_ID}", headers=h).json()
    assert (one["in_scope"], one["devices"], one["assets"]) == (False, 0, 0)
