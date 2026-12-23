"""GET /dashboard/summary (SPEC §16.8): every number must equal a direct SQL count."""

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models import Alert, AssetStatus
from tests.api.test_checks import API, asset, signed_in
from tests.api.test_status import add_check
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets

STATUSES = ("ok", "warn", "down", "nodata", "maintenance")


def summary(client: TestClient) -> dict[str, Any]:
    r = client.get(f"{API}/dashboard/summary")
    assert r.status_code == 200, r.text
    return dict(r.json())


def sql(db: Session, q: str, **p: Any) -> Any:
    return db.execute(text(q), p).scalar()


def world(client: TestClient, db: Session) -> dict[str, str]:
    """Floor 1 seed + a few monitored devices in each status + flags and dates."""
    seed_floor1(db)
    seed_floor1_assets(db)
    h = signed_in(client, db)
    now = datetime.now(UTC)
    for i, st in enumerate(["ok", "ok", "warn", "down", "maintenance"]):
        a = asset(client, h, name=f"mon-{i}", ip_address=f"10.9.0.{i + 1}")
        add_check(client, h, a["id"])
        db.merge(AssetStatus(asset_id=uuid.UUID(a["id"]), status=st, since=now, last_check_at=now, reason=""))
    stale = asset(client, h, name="stale", ip_address="10.9.0.99")
    add_check(client, h, stale["id"], interval_s=60)
    db.merge(
        AssetStatus(
            asset_id=uuid.UUID(stale["id"]),
            status="ok",
            since=now,
            last_check_at=now - timedelta(hours=1),
            reason="",
        )
    )
    asset(client, h, name="not-asset", is_asset=False, lifecycle="spare")
    asset(client, h, name="soon", warranty_end=(date.today() + timedelta(days=30)).isoformat())
    asset(client, h, name="later", warranty_end=(date.today() + timedelta(days=200)).isoformat())
    gone = asset(client, h, name="gone")
    client.request(
        "DELETE", f"{API}/assets/{gone['id']}", headers=h, json={"version": gone["version"], "reason": "test"}
    )
    db.commit()
    return h


def test_totals_match_the_database(client: TestClient, db: Session) -> None:
    world(client, db)
    s = summary(client)
    t = s["totals"]
    assert t["assets"] == sql(db, "SELECT count(*) FROM assets WHERE deleted_at IS NULL")
    assert t["not_asset"] == sql(db, "SELECT count(*) FROM assets WHERE deleted_at IS NULL AND NOT is_asset")
    assert t["warranty_90d"] == sql(
        db,
        "SELECT count(*) FROM assets WHERE deleted_at IS NULL"
        " AND warranty_end BETWEEN current_date AND current_date + 90",
    )
    assert (t["ok"], t["warn"], t["down"], t["maintenance"]) == (2, 1, 1, 1)
    assert t["nodata"] == 1  # the stale one: an old 'ok' can't vouch for the device
    assert t["unmonitored"] == t["assets"] - 6
    assert sum(t[k] for k in STATUSES) + t["unmonitored"] == t["assets"]
    assert t["open_alerts"] == sql(db, "SELECT count(*) FROM alerts WHERE state <> 'resolved'")


def test_breakdowns_add_up(client: TestClient, db: Session) -> None:
    world(client, db)
    s = summary(client)
    total = s["totals"]["assets"]
    assert sum(r["total"] for r in s["by_type"]) == total
    for r in s["by_type"]:
        assert r["total"] == sql(
            db, "SELECT count(*) FROM assets WHERE deleted_at IS NULL AND type_code = :t", t=r["type"]
        )
        assert sum(r[k] for k in STATUSES) + r["unmonitored"] == r["total"]
    assert s["by_is_asset"] == {
        "true": sql(db, "SELECT count(*) FROM assets WHERE deleted_at IS NULL AND is_asset"),
        "false": sql(db, "SELECT count(*) FROM assets WHERE deleted_at IS NULL AND NOT is_asset"),
    }
    assert sum(s["by_lifecycle"].values()) == total
    assert s["by_lifecycle"]["spare"] == 1
    f1 = next(f for f in s["by_floor"] if f["level"] == 1)
    assert f1["total"] == 11  # the seed: rack contents count on the rack's floor
    assert f1["name"] and f1["floor_id"]


def test_lists_and_times(client: TestClient, db: Session) -> None:
    world(client, db)
    s = summary(client)
    assert len(s["recent_changes"]) == 10
    first = s["recent_changes"][0]
    assert first["kind"] == "deleted" and first["asset_name"] == "gone" and first["user_name"]
    assert s["open_alerts"] == []
    assert s["generated_at"] and s["data_updated_at"]
    assert s["monitor_heartbeat_at"] is None


def test_open_alerts_are_the_newest_five(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, name="sw")
    now = datetime.now(UTC)
    for i in range(7):
        db.add(
            Alert(
                asset_id=uuid.UUID(a["id"]),
                severity="down",
                title=f"t{i}",
                detail="",
                dedup_key=f"k{i}",
                opened_at=now - timedelta(minutes=10 - i),
                state="ack" if i == 6 else "open",
            )
        )
    db.add(
        Alert(
            asset_id=uuid.UUID(a["id"]),
            severity="down",
            title="done",
            detail="",
            dedup_key="kx",
            opened_at=now,
            state="resolved",
        )
    )
    db.commit()
    s = summary(client)
    assert [x["title"] for x in s["open_alerts"]] == ["t6", "t5", "t4", "t3", "t2"]
    assert s["open_alerts"][0]["asset_name"] == "sw"
    assert s["totals"]["open_alerts"] == 7


def test_an_empty_database_still_answers(client: TestClient, db: Session) -> None:
    signed_in(client, db)
    s = summary(client)
    assert s["totals"]["assets"] == 0 and s["by_floor"] == [] and s["data_updated_at"] is None


def test_answers_under_300ms_at_5000_assets(client: TestClient, db: Session) -> None:
    import time

    from sqlalchemy import insert

    from app.models import Asset

    signed_in(client, db)
    db.execute(
        insert(Asset),
        [
            {
                "id": uuid.uuid4(),
                "name": f"n{i}",
                "type_code": "pc" if i % 2 else "switch",
                "lifecycle": "in_use",
                "is_asset": bool(i % 5),
                "extra": {},
            }
            for i in range(5000)
        ],
    )
    db.commit()
    summary(client)
    t = time.perf_counter()
    s = summary(client)
    assert s["totals"]["assets"] == 5000
    assert (time.perf_counter() - t) * 1000 < 300
