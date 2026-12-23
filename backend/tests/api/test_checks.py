import socket
import threading
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import AuditLog, CheckResult, MonitorCheck
from tests.api.test_auth import login
from tests.factories import make_user

API = "/api/v1"


def signed_in(
    client: TestClient, db: Session, role: str = "it_system", username: str = "somchai"
) -> dict[str, str]:
    make_user(db, username=username, role=role)
    return {"X-CSRF-Token": login(client, username)}


def asset(client: TestClient, h: dict[str, str], **body: Any) -> dict[str, Any]:
    r = client.post(f"{API}/assets", headers=h, json={"name": "Switch #1", "type_code": "switch", **body})
    assert r.status_code == 201, r.text
    return dict(r.json())


@pytest.fixture
def listening() -> Iterator[int]:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    s.listen()
    stop = threading.Event()

    def accept() -> None:
        s.settimeout(0.2)
        while not stop.is_set():
            try:
                c, _ = s.accept()
                c.close()
            except OSError:
                pass

    t = threading.Thread(target=accept, daemon=True)
    t.start()
    yield int(s.getsockname()[1])
    stop.set()
    t.join()
    s.close()


# ---- create -------------------------------------------------------------------


def test_create_defaults_from_asset_ip_and_type(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    r = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={})
    assert r.status_code == 201, r.text
    c = r.json()
    assert (c["kind"], c["target"], c["port"], c["interval_s"], c["timeout_ms"]) == (
        "icmp",
        "192.0.2.21",
        None,
        60,
        2000,
    )
    assert (c["fail_threshold"], c["warn_latency_ms"], c["enabled"], c["version"]) == (3, 200, True, 1)
    assert db.query(AuditLog).filter_by(table_name="monitor_checks", action="created").count() == 1


def test_type_default_tcp_port(client: TestClient, db: Session) -> None:
    from app.models import AssetType

    db.get(AssetType, "nvr").default_check = "tcp:443"  # type: ignore[union-attr]
    db.commit()
    h = signed_in(client, db)
    a = asset(client, h, name="NVR", type_code="nvr", ip_address="10.10.9.9")
    c = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={}).json()
    assert (c["kind"], c["port"]) == ("tcp", 443)
    db.get(AssetType, "nvr").default_check = "icmp"  # type: ignore[union-attr]  # seeded table: put it back
    db.commit()


def test_http_check_defaults_and_explicit_target(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h)  # no IP
    r = client.post(
        f"{API}/assets/{a['id']}/checks", headers=h, json={"kind": "http", "target": "nas01.example.local"}
    )
    assert r.status_code == 201, r.text
    assert (r.json()["port"], r.json()["path"]) == (80, "/")


def test_needs_a_target(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h)  # no IP and none given
    r = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={"kind": "icmp"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "TARGET_REQUIRED"


def test_type_without_monitoring_needs_explicit_kind(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, name="โต๊ะ", type_code="monitor", ip_address="10.0.0.5")
    r = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={})
    assert r.status_code == 422 and r.json()["error"]["code"] == "KIND_REQUIRED"


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "icmp", "interval_s": 10},  # never faster than every 30 s (SPEC)
        {"kind": "icmp", "timeout_ms": 50},
        {"kind": "tcp"},  # port required
        {"kind": "tcp", "port": 70000},
        {"kind": "icmp", "port": 80},  # ping has no port
        {"kind": "http", "path": "no-slash"},
        {"kind": "http", "path": "/a b"},
        {"kind": "icmp", "target": "http://10.0.0.1"},
        {"kind": "icmp", "target": "10.0.0.1;reboot"},
        {"kind": "snmp"},
        {"kind": "icmp", "fail_threshold": 0},
    ],
)
def test_validation(client: TestClient, db: Session, body: dict[str, Any]) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.1")
    r = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json=body)
    assert r.status_code == 422, (body, r.text)


def test_roles(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.1")
    c = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={}).json()
    client.post(f"{API}/auth/logout", headers=h)
    v = signed_in(client, db, "it_operator", "viewer1")
    assert client.get(f"{API}/assets/{a['id']}/checks").json()[0]["id"] == c["id"]
    assert client.post(f"{API}/assets/{a['id']}/checks", headers=v, json={}).status_code == 403
    assert (
        client.patch(f"{API}/checks/{c['id']}", headers=v, json={"version": 1, "enabled": False}).status_code
        == 403
    )
    assert client.post(f"{API}/checks/{c['id']}/run", headers=v).status_code == 403


def test_deleted_asset_cannot_get_checks(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.1")
    client.request(
        "DELETE", f"{API}/assets/{a['id']}", headers=h, json={"version": a["version"], "reason": "ทดสอบ"}
    )
    assert client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={}).status_code == 404


# ---- update / delete -------------------------------------------------------------


def test_patch_with_version_and_delete(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.1")
    c = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={}).json()
    r = client.patch(
        f"{API}/checks/{c['id']}", headers=h, json={"version": 1, "interval_s": 120, "enabled": False}
    )
    assert r.status_code == 200 and (r.json()["interval_s"], r.json()["enabled"], r.json()["version"]) == (
        120,
        False,
        2,
    )
    stale = client.patch(f"{API}/checks/{c['id']}", headers=h, json={"version": 1, "interval_s": 300})
    assert stale.status_code == 409 and stale.json()["error"]["details"]["current"]["interval_s"] == 120
    bad = client.patch(f"{API}/checks/{c['id']}", headers=h, json={"version": 2, "interval_s": 5})
    assert bad.status_code == 422
    port_on_ping = client.patch(f"{API}/checks/{c['id']}", headers=h, json={"version": 2, "port": 22})
    assert port_on_ping.status_code == 422

    d = client.request("DELETE", f"{API}/checks/{c['id']}", headers=h, json={"version": 2})
    assert d.status_code == 204
    assert client.get(f"{API}/assets/{a['id']}/checks").json() == []
    assert db.query(AuditLog).filter_by(table_name="monitor_checks", action="deleted").count() == 1


# ---- run now / results -------------------------------------------------------------


def test_run_now_records_a_result(client: TestClient, db: Session, listening: int) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="127.0.0.1")
    c = client.post(
        f"{API}/assets/{a['id']}/checks", headers=h, json={"kind": "tcp", "port": listening}
    ).json()
    r = client.post(f"{API}/checks/{c['id']}/run", headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["ok"] is True and r.json()["latency_ms"] is not None
    res = client.get(f"{API}/checks/{c['id']}/results").json()
    assert len(res) == 1 and res[0]["ok"] is True


def test_results_window_newest_first(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.1")
    c = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={}).json()
    now = datetime.now(UTC)
    for mins, ok in [(5, True), (90, False), (60 * 30, True)]:
        db.add(
            CheckResult(
                check_id=c["id"],
                at=now - timedelta(minutes=mins),
                ok=ok,
                latency_ms=1.5 if ok else None,
                detail="",
            )
        )
    db.commit()
    r = client.get(f"{API}/checks/{c['id']}/results", params={"hours": 2}).json()
    assert [x["ok"] for x in r] == [True, False]
    assert client.get(f"{API}/checks/{c['id']}/results", params={"hours": 24 * 31}).status_code == 422
    assert len(client.get(f"{API}/checks/{c['id']}/results", params={"hours": 48}).json()) == 3


def test_deleting_a_check_removes_its_results(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.1")
    c = client.post(f"{API}/assets/{a['id']}/checks", headers=h, json={}).json()
    db.add(CheckResult(check_id=c["id"], at=datetime.now(UTC), ok=True, latency_ms=1, detail=""))
    db.commit()
    client.request("DELETE", f"{API}/checks/{c['id']}", headers=h, json={"version": 1})
    db.expire_all()
    assert db.query(CheckResult).count() == 0 and db.query(MonitorCheck).count() == 0


def test_one_enabled_ping_per_target(client: TestClient, db: Session) -> None:
    """At most one ping per device per 30 s (SPEC §11): a second enabled ICMP check on a target is refused."""
    h = signed_in(client, db)
    a, b = asset(client, h), asset(client, h, name="Switch #2")
    url = lambda x: f"{API}/assets/{x['id']}/checks"  # noqa: E731
    first = client.post(url(a), headers=h, json={"kind": "icmp", "target": "10.9.9.9"}).json()
    again = client.post(url(b), headers=h, json={"kind": "icmp", "target": "10.9.9.9"})
    assert again.status_code == 409 and again.json()["error"]["code"] == "PING_TAKEN"
    tcp = client.post(url(b), headers=h, json={"kind": "tcp", "target": "10.9.9.9", "port": 22})
    assert tcp.status_code == 201  # other kinds are not pings
    off = client.post(url(b), headers=h, json={"kind": "icmp", "target": "10.9.9.9", "enabled": False})
    assert off.status_code == 201, off.text  # a disabled one pings nothing
    on = client.patch(f"{API}/checks/{off.json()['id']}", headers=h, json={"version": 1, "enabled": True})
    assert on.status_code == 409 and on.json()["error"]["code"] == "PING_TAKEN"
    moved = client.patch(f"{API}/checks/{tcp.json()['id']}", headers=h, json={"version": 1, "kind": "icmp"})
    assert moved.status_code == 409  # becoming a ping counts too
    mine = client.patch(f"{API}/checks/{first['id']}", headers=h, json={"version": 1, "interval_s": 120})
    assert mine.status_code == 200, mine.text  # the one ping may still be edited
