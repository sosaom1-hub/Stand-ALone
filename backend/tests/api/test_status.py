"""asset_status, the checker heartbeat, and the scheduler (Task 12)."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import AssetStatus, CheckResult, MonitorCheck
from app.monitor.probes import ProbeResult
from app.monitor.runner import CheckSpec
from app.monitor.scheduler import Scheduler
from app.services import status as svc
from tests.api.test_checks import API, asset, signed_in


def add_check(client: TestClient, h: dict[str, str], asset_id: str, **body: Any) -> dict[str, Any]:
    r = client.post(f"{API}/assets/{asset_id}/checks", headers=h, json={"kind": "icmp", **body})
    assert r.status_code == 201, r.text
    return dict(r.json())


def results(
    db: Session, check_id: str, *oks: bool, latency: float = 5.0, start: datetime | None = None
) -> None:
    """Insert results oldest → newest, one minute apart, the last one at `start` (default now)."""
    end = start or datetime.now(UTC)
    for i, ok in enumerate(oks):
        db.add(
            CheckResult(
                check_id=uuid.UUID(check_id),
                at=end - timedelta(minutes=len(oks) - 1 - i),
                ok=ok,
                latency_ms=latency if ok else None,
                detail="ตอบกลับ ping" if ok else "ไม่ตอบ ping",
            )
        )
    db.commit()


# ---- status service + API ------------------------------------------------------------


def test_status_follows_results_and_keeps_since_until_it_changes(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    c = add_check(client, h, a["id"])
    aid = uuid.UUID(a["id"])
    assert svc.recompute(db, aid).status == "nodata"  # a check but no results yet

    results(db, c["id"], True)
    up = svc.recompute(db, aid)
    assert up.status == "ok"
    first_since = up.since
    results(db, c["id"], True)
    assert svc.recompute(db, aid).since == first_since  # unchanged status keeps its 'since'

    for _ in range(3):  # each newer than the last success
        results(db, c["id"], False)
    down = svc.recompute(db, aid)
    assert down.status == "down"
    assert "3 ครั้งติดกัน" in down.reason
    assert down.since > first_since

    r = client.get(f"{API}/assets/{a['id']}/status")
    assert r.status_code == 200
    assert r.json()["status"] == "down"


def test_disabled_or_deleted_checks_leave_nodata(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    c = add_check(client, h, a["id"])
    results(db, c["id"], True)
    svc.recompute(db, uuid.UUID(a["id"]))
    r = client.patch(f"{API}/checks/{c['id']}", headers=h, json={"version": c["version"], "enabled": False})
    assert r.status_code == 200
    st = client.get(f"{API}/assets/{a['id']}/status").json()
    assert (st["status"], st["reason"]) == ("nodata", "ยังไม่ได้ตั้งค่าการตรวจ")


def test_asset_without_anything_is_nodata(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h)
    st = client.get(f"{API}/assets/{a['id']}/status").json()
    assert st["status"] == "nodata"
    assert st["since"] is None


def test_stale_status_reads_as_nodata(client: TestClient, db: Session) -> None:
    """If the checker stopped, an old 'ok' must not keep looking healthy."""
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    c = add_check(client, h, a["id"], interval_s=60)
    results(db, c["id"], True, start=datetime.now(UTC) - timedelta(minutes=10))
    db.merge(
        AssetStatus(
            asset_id=uuid.UUID(a["id"]),
            status="ok",
            reason="ping: ตอบปกติ",
            since=datetime.now(UTC) - timedelta(hours=1),
            last_check_at=datetime.now(UTC) - timedelta(minutes=10),
        )
    )
    db.commit()
    st = client.get(f"{API}/assets/{a['id']}/status").json()
    assert st["status"] == "nodata"
    assert "ไม่มีผลตรวจใหม่" in st["reason"]


def test_status_list_for_a_floor(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    b = asset(client, h, name="Switch #2", ip_address="192.0.2.22")
    c = add_check(client, h, a["id"])
    results(db, c["id"], True)
    svc.recompute(db, uuid.UUID(a["id"]))
    r = client.get(f"{API}/status")
    assert r.status_code == 200
    by_id = {x["asset_id"]: x for x in r.json()["assets"]}
    assert by_id[a["id"]]["status"] == "ok"
    assert b["id"] not in by_id  # no row = nodata; the UI defaults to it
    assert r.json()["monitor"]["alive"] is False


def test_run_now_updates_the_status(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h)
    c = add_check(client, h, a["id"], kind="tcp", target="127.0.0.1", port=9)  # nothing listens on 9
    r = client.post(f"{API}/checks/{c['id']}/run", headers=h)
    assert r.status_code == 200 and r.json()["ok"] is False
    st = client.get(f"{API}/assets/{a['id']}/status").json()
    assert st["status"] == "nodata"  # 1/3 failures and never seen up
    assert "1/3" in st["reason"]


def test_viewers_can_read_status(client: TestClient, db: Session) -> None:
    signed_in(client, db, "it_operator", "viewer1")
    assert client.get(f"{API}/status").status_code == 200
    assert client.get(f"{API}/monitor/health").status_code == 200


# ---- heartbeat ------------------------------------------------------------------------


def test_heartbeat_tells_whether_the_checker_runs(client: TestClient, db: Session) -> None:
    signed_in(client, db, "it_operator", "viewer1")
    assert client.get(f"{API}/monitor/health").json() == {
        "alive": False,
        "beat_at": None,
        "started_at": None,
        "checks": 0,
        "host": None,
    }
    now = datetime.now(UTC)
    svc.beat(db, pid=4242, host="mac-it", started_at=now - timedelta(minutes=5), checks=7, now=now)
    hb = client.get(f"{API}/monitor/health").json()
    assert hb["alive"] is True and hb["checks"] == 7 and hb["host"] == "mac-it"
    svc.beat(
        db,
        pid=4242,
        host="mac-it",
        started_at=now - timedelta(minutes=5),
        checks=7,
        now=now - timedelta(seconds=svc.ALIVE_WITHIN_S + 1),
    )
    assert client.get(f"{API}/monitor/health").json()["alive"] is False


# ---- scheduler ------------------------------------------------------------------------


class FakeProbe:
    def __init__(self, ok: bool = True) -> None:
        self.ok = ok
        self.calls: list[str] = []

    async def __call__(self, spec: CheckSpec) -> ProbeResult:
        self.calls.append(spec.target)
        return ProbeResult(self.ok, 3.0 if self.ok else None, "ตอบกลับ ping" if self.ok else "ไม่ตอบ ping")


class Clock:
    def __init__(self) -> None:
        self.t = datetime(2026, 11, 11, 9, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.t


def scheduler(engine: Engine, probe: FakeProbe, clock: Clock) -> Scheduler:
    return Scheduler(lambda: Session(engine), probe=probe, clock=clock, jitter=lambda interval: 0.0)


def test_scheduler_probes_each_check_once_per_interval(
    client: TestClient, db: Session, engine: Engine
) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    c = add_check(client, h, a["id"], interval_s=60)
    off = add_check(client, h, a["id"], target="192.0.2.99")
    client.patch(f"{API}/checks/{off['id']}", headers=h, json={"version": off["version"], "enabled": False})
    probe, clock = FakeProbe(), Clock()
    s = scheduler(engine, probe, clock)

    assert asyncio.run(s.run_once()) == 1
    assert probe.calls == ["192.0.2.21"]  # disabled check skipped
    clock.t += timedelta(seconds=30)
    assert asyncio.run(s.run_once()) == 0  # not due yet: never faster than the interval
    clock.t += timedelta(seconds=30)
    assert asyncio.run(s.run_once()) == 1
    rows = db.scalars(select(CheckResult).where(CheckResult.check_id == uuid.UUID(c["id"]))).all()
    assert len(rows) == 2
    db.expire_all()
    assert db.get(AssetStatus, uuid.UUID(a["id"])).status == "ok"  # type: ignore[union-attr]


def test_scheduler_marks_down_after_threshold_and_beats(
    client: TestClient, db: Session, engine: Engine
) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    add_check(client, h, a["id"], interval_s=30, fail_threshold=2)
    probe, clock = FakeProbe(ok=False), Clock()
    s = scheduler(engine, probe, clock)
    for _ in range(2):
        asyncio.run(s.run_once())
        clock.t += timedelta(seconds=30)
    db.expire_all()
    st = db.get(AssetStatus, uuid.UUID(a["id"]))
    assert st is not None and st.status == "down"
    asyncio.run(s.heartbeat())
    assert svc.health(db, now=clock.t).checks == 1


def test_scheduler_skips_deleted_assets(client: TestClient, db: Session, engine: Engine) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="192.0.2.21")
    add_check(client, h, a["id"])
    r = client.request(
        "DELETE", f"{API}/assets/{a['id']}", headers=h, json={"version": a["version"], "reason": "จำหน่ายแล้ว"}
    )
    assert r.status_code in (200, 204), r.text
    probe = FakeProbe()
    assert asyncio.run(scheduler(engine, probe, Clock()).run_once()) == 0
    assert db.scalar(select(MonitorCheck).where(MonitorCheck.asset_id == uuid.UUID(a["id"]))) is not None
