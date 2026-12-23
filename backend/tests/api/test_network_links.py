"""SPEC §23 network-links: one cable per port, removing, the route up, port map, Excel."""

import io
from typing import Any

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Revision
from tests.api.test_checks import asset, signed_in

API = "/api/v1"


def cable(
    client: TestClient,
    h: dict[str, str],
    a: dict[str, Any],
    a_port: str,
    b: dict[str, Any],
    b_port: str | None = None,
    **more: Any,
) -> Any:
    return client.post(
        f"{API}/links",
        headers=h,
        json={"a_asset_id": a["id"], "a_port": a_port, "b_asset_id": b["id"], "b_port": b_port, **more},
    )


def links(client: TestClient, h: dict[str, str], a: dict[str, Any]) -> dict[str, Any]:
    r = client.get(f"{API}/assets/{a['id']}/links", headers=h)
    assert r.status_code == 200, r.text
    return dict(r.json())


def net(client: TestClient, h: dict[str, str]) -> dict[str, dict[str, Any]]:
    return {
        "fw": asset(client, h, name="Firewall", type_code="firewall"),
        "core": asset(client, h, name="SW-CORE"),
        "sw": asset(client, h, name="SW-F1-01"),
        "pc": asset(client, h, name="PC-ACC-01", type_code="pc"),
        "pc2": asset(client, h, name="PC-ACC-02", type_code="pc"),
    }


def test_a_cable_shows_on_both_ends(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    r = cable(client, h, n["sw"], "5", n["pc"], None, vlan="10", medium="utp", note="โต๊ะบัญชี")
    assert r.status_code == 201, r.text
    [on_sw] = links(client, h, n["sw"])["links"]
    assert on_sw["port"] == "5" and on_sw["peer_name"] == "PC-ACC-01" and on_sw["peer_port"] is None
    assert on_sw["vlan"] == "10" and on_sw["note"] == "โต๊ะบัญชี"
    [on_pc] = links(client, h, n["pc"])["links"]
    assert on_pc["port"] is None and on_pc["peer_name"] == "SW-F1-01" and on_pc["peer_port"] == "5"
    assert (on_sw["end"], on_pc["end"]) == ("a", "b")
    revs = db.scalars(select(Revision).where(Revision.entity == "network_link")).all()
    assert [r.action for r in revs] == ["create"]
    hist = client.get(f"{API}/revisions", headers=h, params={"entity": "network_link"}).json()
    assert hist["items"][0]["label"] == "SW-F1-01 พอร์ต 5 ↔ PC-ACC-01"


def test_one_cable_per_port_whichever_end(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    assert cable(client, h, n["sw"], "5", n["pc"]).status_code == 201
    same_end = cable(client, h, n["sw"], "5", n["pc2"])
    assert same_end.status_code == 409 and same_end.json()["error"]["code"] == "PORT_TAKEN"
    assert "PC-ACC-01" in same_end.json()["error"]["message"]  # says what the port is joined to
    other_end = cable(client, h, n["core"], "3", n["sw"], "5")  # SW-F1-01 port 5 is taken, as the b end
    assert other_end.status_code == 409 and other_end.json()["error"]["code"] == "PORT_TAKEN"
    assert cable(client, h, n["pc"], "1", n["pc"]).status_code == 422  # a cable has two different ends


def test_removing_frees_the_port_and_hides_the_cable(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    link = cable(client, h, n["sw"], "5", n["pc"]).json()
    r = client.post(f"{API}/links/{link['id']}/remove", headers=h, json={"version": link["version"]})
    assert r.status_code == 204, r.text
    assert links(client, h, n["sw"])["links"] == []
    assert cable(client, h, n["sw"], "5", n["pc2"]).status_code == 201


def test_edit_checks_the_version(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    link = cable(client, h, n["sw"], "5", n["pc"]).json()
    ok = client.patch(f"{API}/links/{link['id']}", headers=h, json={"version": link["version"], "vlan": "20"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["vlan"] == "20" and ok.json()["version"] == link["version"] + 1
    stale = client.patch(
        f"{API}/links/{link['id']}", headers=h, json={"version": link["version"], "note": "x"}
    )
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "VERSION_CONFLICT"
    clash = cable(client, h, n["sw"], "6", n["pc2"]).json()
    moved = client.patch(
        f"{API}/links/{clash['id']}", headers=h, json={"version": clash["version"], "a_port": "5"}
    )
    assert moved.status_code == 409 and moved.json()["error"]["code"] == "PORT_TAKEN"


def test_the_route_goes_up_to_the_core_and_stops_on_a_loop(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    for args in (
        (n["sw"], "5", n["pc"], None),
        (n["sw"], "24", n["core"], "3"),
        (n["core"], "1", n["fw"], "LAN1"),
        (n["sw"], "6", n["pc2"], None),
        (n["fw"], "LAN2", n["sw"], "23"),  # a loop back down to the access switch
    ):
        assert cable(client, h, *args).status_code == 201
    route = links(client, h, n["pc"])["route"]
    names = [hop["name"] for hop in route]
    assert names[:2] == ["PC-ACC-01", "SW-F1-01"]
    assert len(names) == len(set(names))  # each device once: the loop does not go round
    assert route[1]["port_in"] == "5"
    assert "Firewall" in names


def test_a_deleted_device_takes_its_cables_out_of_sight(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    assert cable(client, h, n["sw"], "5", n["pc"]).status_code == 201
    r = client.request(
        "DELETE",
        f"{API}/assets/{n['pc']['id']}",
        headers=h,
        json={"version": n["pc"]["version"], "reason": "เสีย"},
    )
    assert r.status_code in (200, 204), r.text
    assert links(client, h, n["sw"])["links"] == []


def test_an_operator_looks_but_does_not_change(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    op = signed_in(client, db, "it_operator", username="op")
    assert client.get(f"{API}/assets/{n['sw']['id']}/links", headers=op).status_code == 200
    assert cable(client, op, n["sw"], "5", n["pc"]).status_code == 403
    assert (
        client.put(f"{API}/assets/{n['sw']['id']}/ports", headers=op, json={"port_count": 24}).status_code
        == 403
    )


def test_port_map_and_excel(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    n = net(client, h)
    r = client.put(f"{API}/assets/{n['sw']['id']}/ports", headers=h, json={"port_count": 24})
    assert r.status_code == 200, r.text
    assert r.json()["port_count"] == 24 and r.json()["version"] == n["sw"]["version"] + 1
    assert (
        client.put(f"{API}/assets/{n['sw']['id']}/ports", headers=h, json={"port_count": 500}).status_code
        == 422
    )
    assert cable(client, h, n["sw"], "5", n["pc"]).status_code == 201
    assert cable(client, h, n["sw"], "SFP1", n["core"], "1", medium="fiber").status_code == 201
    got = links(client, h, n["sw"])
    assert got["port_count"] == 24 and len(got["ports"]) == 24
    assert got["ports"][4]["port"] == "5" and got["ports"][4]["peer_name"] == "PC-ACC-01"
    assert got["ports"][0]["peer_name"] is None
    x = client.get(f"{API}/assets/{n['sw']['id']}/ports.xlsx", headers=h)
    assert x.status_code == 200
    ws = load_workbook(io.BytesIO(x.content)).active
    values = [[c for c in row] for row in ws.iter_rows(values_only=True)]
    flat = [str(v) for row in values for v in row if v is not None]
    assert "PC-ACC-01" in flat and "SFP1" in flat and "SW-CORE" in flat
    port_rows = [row for row in values if row[1] in {str(i) for i in range(1, 25)}]
    assert len(port_rows) == 24  # every port of the switch, the empty ones too
