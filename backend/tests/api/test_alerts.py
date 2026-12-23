"""Alerts and maintenance windows (SPEC §4.4, Task 13): open on down, dedup, auto-resolve, ack/resolve."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Alert, AuditLog, Floor
from app.services import status as svc
from tests.api.test_auth import login
from tests.api.test_checks import API, asset, signed_in
from tests.api.test_status import add_check, results
from tests.factories import make_user
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets


def down(db: Session, check_id: str, aid: uuid.UUID, n: int = 3) -> None:
    for _ in range(n):  # one at a time, so each is newer than anything before it
        results(db, check_id, False)
    svc.recompute(db, aid)


def watched(
    client: TestClient, db: Session
) -> tuple[dict[str, str], dict[str, Any], dict[str, Any], uuid.UUID]:
    h = signed_in(client, db)
    a = asset(client, h, name="Core Switch", ip_address="192.0.2.21")
    c = add_check(client, h, a["id"])
    return h, a, c, uuid.UUID(a["id"])


def alerts(client: TestClient, **params: Any) -> list[dict[str, Any]]:
    r = client.get(f"{API}/alerts", params=params)
    assert r.status_code == 200, r.text
    return list(r.json())


# ---- open / dedup / auto-resolve --------------------------------------------------------------


def test_down_opens_one_alert_and_recovery_closes_it(client: TestClient, db: Session) -> None:
    _, a, c, aid = watched(client, db)
    results(db, c["id"], True)
    svc.recompute(db, aid)
    assert alerts(client) == []
    down(db, c["id"], aid)
    down(db, c["id"], aid, 2)  # still down: no second alert
    [al] = alerts(client)
    assert (al["severity"], al["state"], al["asset_id"]) == ("down", "open", a["id"])
    assert "Core Switch" in al["title"] and al["detail"]
    assert al["asset_name"] == "Core Switch"
    results(db, c["id"], True)
    svc.recompute(db, aid)
    [al] = alerts(client)
    assert al["state"] == "resolved" and al["resolved_at"] and al["resolved_by_name"] is None  # by itself


def test_the_database_refuses_a_duplicate_open_alert(db: Session, client: TestClient) -> None:
    _, _, c, aid = watched(client, db)
    down(db, c["id"], aid)
    db.add(Alert(asset_id=aid, severity="down", title="x", detail="", dedup_key=f"down:{aid}"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_slow_answers_open_a_warning_that_turns_into_down(client: TestClient, db: Session) -> None:
    _, _, c, aid = watched(client, db)
    results(db, c["id"], True, True, True, latency=900)
    svc.recompute(db, aid)
    assert [(x["severity"], x["state"]) for x in alerts(client)] == [("warn", "open")]
    down(db, c["id"], aid)
    got = {x["severity"]: x["state"] for x in alerts(client)}
    assert got == {"warn": "resolved", "down": "open"}


# ---- ack / resolve ------------------------------------------------------------------------------


def test_anyone_can_acknowledge_and_it_still_closes_by_itself(client: TestClient, db: Session) -> None:
    _, _, c, aid = watched(client, db)
    down(db, c["id"], aid)
    [al] = alerts(client, state="open")
    client.cookies.clear()
    make_user(db, username="op1", role="it_operator")
    h = {"X-CSRF-Token": login(client, "op1")}
    r = client.post(f"{API}/alerts/{al['id']}/ack", headers=h, json={"note": "กำลังไปดู"})
    assert r.status_code == 200, r.text
    assert (r.json()["state"], r.json()["acked_by_name"], r.json()["note"]) == ("ack", "Op1", "กำลังไปดู")
    assert alerts(client, state="open") == []
    assert db.scalars(select(AuditLog).where(AuditLog.action == "alert_ack")).one()
    results(db, c["id"], True)
    svc.recompute(db, aid)
    assert alerts(client)[0]["state"] == "resolved"
    r = client.post(f"{API}/alerts/{al['id']}/ack", headers=h, json={})
    assert r.status_code == 409 and r.json()["error"]["code"] == "ALERT_RESOLVED"


def test_closing_by_hand_while_still_down_opens_a_new_one_next_time(client: TestClient, db: Session) -> None:
    h, _, c, aid = watched(client, db)
    down(db, c["id"], aid)
    [al] = alerts(client)
    r = client.post(f"{API}/alerts/{al['id']}/resolve", headers=h, json={"note": "ปิดเครื่องถาวร"})
    assert r.status_code == 200
    assert r.json()["state"] == "resolved" and r.json()["resolved_by_name"]
    down(db, c["id"], aid, 1)
    assert [x["state"] for x in alerts(client)] == ["open", "resolved"]  # newest first


def test_filters_and_unknown_alert(client: TestClient, db: Session) -> None:
    h, _, c, aid = watched(client, db)
    down(db, c["id"], aid)
    assert len(alerts(client, severity="down", q="core")) == 1
    assert alerts(client, q="ไม่มีชื่อนี้") == []
    assert alerts(client, state="resolved") == []
    assert client.get(f"{API}/alerts", params={"state": "x"}).status_code == 422
    r = client.post(f"{API}/alerts/{uuid.uuid4()}/ack", headers=h, json={})
    assert r.status_code == 404


# ---- maintenance windows --------------------------------------------------------------------------


def window(client: TestClient, h: dict[str, str], **body: Any) -> Any:
    now = datetime.now(UTC)
    payload = {
        "starts_at": (now - timedelta(minutes=5)).isoformat(),
        "ends_at": (now + timedelta(hours=1)).isoformat(),
        "reason": "ย้ายตู้",
        **body,
    }
    return client.post(f"{API}/maintenance-windows", headers=h, json=payload)


def test_a_window_on_the_asset_means_maintenance_and_no_alert(client: TestClient, db: Session) -> None:
    h, a, c, aid = watched(client, db)
    r = window(client, h, asset_id=a["id"])
    assert r.status_code == 201, r.text
    down(db, c["id"], aid)
    st = client.get(f"{API}/assets/{a['id']}/status").json()
    assert st["status"] == "maintenance" and "ย้ายตู้" in st["reason"]
    assert alerts(client) == []
    # cancelling it brings the real status back at once
    assert client.delete(f"{API}/maintenance-windows/{r.json()['id']}", headers=h).status_code == 204
    assert client.get(f"{API}/assets/{a['id']}/status").json()["status"] == "down"
    assert len(alerts(client, state="open")) == 1
    listed = client.get(f"{API}/maintenance-windows").json()
    assert listed[0]["cancelled_at"] and listed[0]["created_by_name"]


def test_a_window_on_the_floor_covers_what_is_on_it_and_in_its_racks(client: TestClient, db: Session) -> None:
    seed_floor1(db)
    seed_floor1_assets(db)
    floor = db.scalars(select(Floor).where(Floor.level == 1)).one()
    h = signed_in(client, db)
    sw = next(x for x in client.get(f"{API}/assets", params={"q": "Cisco Switch #1"}).json()["items"])
    c = add_check(client, h, sw["id"], target="10.0.0.2")
    assert window(client, h, floor_id=str(floor.id)).status_code == 201
    down(db, c["id"], uuid.UUID(sw["id"]))
    assert client.get(f"{API}/assets/{sw['id']}/status").json()["status"] == "maintenance"
    assert alerts(client) == []


def test_window_rules(client: TestClient, db: Session) -> None:
    h, a, _, _ = watched(client, db)
    now = datetime.now(UTC)
    assert window(client, h).status_code == 422  # on what?
    assert (
        window(client, h, asset_id=a["id"], ends_at=(now - timedelta(hours=2)).isoformat()).status_code == 422
    )
    assert window(client, h, asset_id=str(uuid.uuid4())).status_code == 404
    ended = window(
        client,
        h,
        asset_id=a["id"],
        starts_at=(now - timedelta(hours=3)).isoformat(),
        ends_at=(now - timedelta(hours=2)).isoformat(),
    )
    assert ended.status_code == 201
    assert [w["id"] for w in client.get(f"{API}/maintenance-windows", params={"active": "true"}).json()] == []
    client.cookies.clear()
    make_user(db, username="op2", role="it_operator")
    h_op = {"X-CSRF-Token": login(client, "op2")}
    assert window(client, h_op, asset_id=a["id"]).status_code == 403


def test_status_list_leaves_out_devices_no_longer_monitored(client: TestClient, db: Session) -> None:
    h, a, c, aid = watched(client, db)
    down(db, c["id"], aid)
    assert [x["asset_id"] for x in client.get(f"{API}/status").json()["assets"]] == [a["id"]]
    r = client.request("DELETE", f"{API}/checks/{c['id']}", headers=h, json={"version": c["version"]})
    assert r.status_code == 204
    assert client.get(f"{API}/status").json()["assets"] == []
    assert alerts(client)[0]["state"] == "resolved"  # and its alert closed by itself
