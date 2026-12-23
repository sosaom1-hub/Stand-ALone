"""SPEC §49: network ports/cables, IT forms and shipping slips write to devices: the device's site rules."""

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.api.test_auth import login
from tests.api.test_site_scope import _as, _world

API = "/api/v1"
FORMS = f"{API}/form-docs"
PERSON = {"full_name": "MANEE SUKSAI", "department": "IT"}


def _scoped(r: Any) -> bool:
    return bool(r.status_code == 403 and r.json()["error"]["code"] == "SITE_SCOPE")


def _switch(client: TestClient, h: dict[str, str], name: str, site: str | None = None) -> str:
    body = {"name": name, "type_code": "switch", **({"site_id": site} if site else {})}
    r = client.post(f"{API}/assets", headers=h, json=body)
    assert r.status_code == 201, r.text
    return str(r.json()["id"])


def test_ports_and_cables_of_another_sites_device_are_refused(client: TestClient, db: Session) -> None:
    w = _world(client, db)
    boss = _as(client, db, "net-boss", "it_system")
    sw_a, sw_b = _switch(client, boss, "SW HQ"), _switch(client, boss, "SW B", w["b"])
    cable = {"a_asset_id": sw_a, "a_port": "1", "b_asset_id": w["pc_a"]}
    lk = client.post(f"{API}/links", headers=boss, json=cable).json()

    h = _as(client, db, "sup", sites=[w["b"]])
    assert _scoped(client.put(f"{API}/assets/{sw_a}/ports", headers=h, json={"port_count": 24}))
    across = {"a_asset_id": sw_b, "a_port": "1", "b_asset_id": w["pc_a"]}
    assert _scoped(client.post(f"{API}/links", headers=h, json=across))
    assert _scoped(client.patch(f"{API}/links/{lk['id']}", headers=h, json={"version": 1, "note": "x"}))
    assert _scoped(client.post(f"{API}/links/{lk['id']}/remove", headers=h, json={"version": 1}))

    assert client.put(f"{API}/assets/{sw_b}/ports", headers=h, json={"port_count": 24}).status_code == 200
    mine = {"a_asset_id": sw_b, "a_port": "2", "b_asset_id": w["pc_b"]}
    assert client.post(f"{API}/links", headers=h, json=mine).status_code == 201
    boss = {"X-CSRF-Token": login(client, "net-boss")}  # an all-site user is not limited
    assert client.post(f"{API}/links/{lk['id']}/remove", headers=boss, json={"version": 1}).status_code == 204
