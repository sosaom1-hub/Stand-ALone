"""Hourly rollups, 30-day raw retention, and the uptime/latency series (SPEC §4.4, Task 14b)."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from app.models import CheckResult, CheckRollup
from app.monitor.scheduler import Scheduler
from app.services import metrics
from tests.api.test_checks import API, asset, signed_in
from tests.api.test_status import add_check

NOW = datetime(2026, 11, 11, 10, 30, tzinfo=UTC)


def put(db: Session, check_id: str, at: datetime, ok: bool, ms: float | None = 10.0) -> None:
    db.add(CheckResult(check_id=uuid.UUID(check_id), at=at, ok=ok, latency_ms=ms if ok else None, detail=""))


def test_rollup_sums_finished_hours_only_and_can_run_again(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    c = add_check(client, h, asset(client, h, ip_address="10.0.0.5")["id"])
    for m in (0, 20, 40):
        put(db, c["id"], datetime(2026, 11, 11, 8, m, tzinfo=UTC), True, 10 + m)
    put(db, c["id"], datetime(2026, 11, 11, 9, 5, tzinfo=UTC), False)
    put(db, c["id"], datetime(2026, 11, 11, 10, 5, tzinfo=UTC), True)  # this hour isn't over yet
    db.commit()
    assert metrics.rollup(db, NOW) == 2
    assert metrics.rollup(db, NOW) == 2  # same answer, no duplicates
    rows = {r.hour.astimezone(UTC).hour: r for r in db.scalars(select(CheckRollup))}
    assert set(rows) == {8, 9}
    assert (rows[8].samples, rows[8].ok_samples, rows[8].avg_latency_ms) == (3, 3, 30.0)
    assert (rows[9].samples, rows[9].ok_samples, rows[9].avg_latency_ms) == (1, 0, None)


def test_purge_keeps_30_days_of_raw_results_and_all_rollups(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    c = add_check(client, h, asset(client, h, ip_address="10.0.0.5")["id"])
    put(db, c["id"], NOW - timedelta(days=31), True)
    put(db, c["id"], NOW - timedelta(days=29), True)
    db.commit()
    assert metrics.housekeep(db, NOW) == {"rolled_hours": 2, "purged": 1}
    assert db.scalar(select(func.count()).select_from(CheckResult)) == 1
    assert db.scalar(select(func.count()).select_from(CheckRollup)) == 2  # the old hour survives as a rollup


def test_series_combines_checks_per_hour_with_uptime(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.5")
    c1 = add_check(client, h, a["id"])
    c2 = add_check(client, h, a["id"], kind="tcp", port=22)
    now = datetime.now(UTC).replace(minute=30, second=0, microsecond=0)
    put(db, c1["id"], now - timedelta(hours=2), True, 10)
    put(db, c2["id"], now - timedelta(hours=2), True, 30)
    put(db, c1["id"], now - timedelta(hours=1), False)
    put(db, c2["id"], now - timedelta(hours=1), True, 20)
    put(db, c1["id"], now - timedelta(days=40), False)  # outside 24 h
    db.commit()
    r = client.get(f"{API}/assets/{a['id']}/metrics", params={"hours": 24})
    assert r.status_code == 200, r.text
    m = r.json()
    assert (m["hours"], m["samples"], m["ok_samples"]) == (24, 4, 3)
    assert m["uptime_pct"] == 75.0
    pts = m["points"]
    assert [(p["samples"], p["ok_samples"], p["avg_latency_ms"]) for p in pts] == [(2, 2, 20.0), (2, 1, 20.0)]
    assert client.get(f"{API}/assets/{a['id']}/metrics", params={"hours": 0}).status_code == 422
    assert client.get(f"{API}/assets/{a['id']}/metrics", params={"hours": 24 * 366}).status_code == 422


def test_series_reads_rollups_once_the_raw_results_are_gone(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, ip_address="10.0.0.5")
    c = add_check(client, h, a["id"])
    old = datetime.now(UTC).replace(minute=10, second=0, microsecond=0) - timedelta(days=40)
    put(db, c["id"], old, True, 50)
    put(db, c["id"], old + timedelta(minutes=5), False)
    db.commit()
    metrics.housekeep(db, datetime.now(UTC))
    m = client.get(f"{API}/assets/{a['id']}/metrics", params={"hours": 24 * 60}).json()
    assert (m["samples"], m["ok_samples"], m["uptime_pct"]) == (2, 1, 50.0)
    assert m["points"][0]["avg_latency_ms"] == 50.0


def test_no_checks_no_numbers(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h)
    m = client.get(f"{API}/assets/{a['id']}/metrics").json()
    assert (m["points"], m["samples"], m["uptime_pct"]) == ([], 0, None)
    assert client.get(f"{API}/assets/{uuid.uuid4()}/metrics").status_code == 404


def test_the_monitor_process_does_the_housekeeping(client: TestClient, db: Session, engine: Engine) -> None:
    h = signed_in(client, db)
    c = add_check(client, h, asset(client, h, ip_address="10.0.0.5")["id"])
    put(db, c["id"], NOW - timedelta(days=31), True)
    db.commit()
    sch = Scheduler(lambda: Session(engine), clock=lambda: NOW)
    assert asyncio.run(sch.housekeep()) == {
        "rolled_hours": 1,
        "purged": 1,
        "outbox_pruned": 0,
    }
