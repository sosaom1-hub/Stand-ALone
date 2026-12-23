"""Backups and the database check (SPEC §16.11 ข, P6.12a). Only the test database is ever dumped here."""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.dbops import backups
from app.models import Asset, AuditLog
from tests.api.test_placement import new_asset, place
from tests.api.test_users_admin import admin

API = "/api/v1/admin"


@pytest.fixture(autouse=True)
def empty_backup_dir() -> None:
    for f in get_settings().backup_dir.rglob("*"):  # jobs/ holds verify and restore jobs
        if f.is_file():
            f.unlink()


def take(client: TestClient, h: dict[str, str]) -> dict[str, Any]:
    r = client.post(f"{API}/backups", headers=h)
    assert r.status_code == 201, r.text
    return dict(r.json())


def check(client: TestClient, h: dict[str, str]) -> dict[str, dict[str, Any]]:
    r = client.post(f"{API}/db/check", headers=h)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] in ("ok", "warn", "fail")
    return {i["key"]: i for i in body["items"]}


def test_backup_now_writes_a_dump_and_its_manifest(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    new_asset(client, h, name="PC", type_code="pc")
    b = take(client, h)
    d = get_settings().backup_dir
    dump = d / b["file"]
    assert dump.read_bytes()[:5] == b"PGDMP"
    assert oct(dump.stat().st_mode & 0o777) == "0o600"
    assert b["sha256"] == hashlib.sha256(dump.read_bytes()).hexdigest()
    assert b["size"] == dump.stat().st_size
    assert b["kind"] == "manual" and b["starred"] is False and b["by"] == "Boss"
    assert b["alembic_revision"] == db.scalar(text("SELECT version_num FROM alembic_version"))
    assert b["row_counts"]["assets"] == db.scalar(select(func.count()).select_from(Asset))
    manifest = json.loads((d / (b["id"] + ".json")).read_text())
    assert manifest["sha256"] == b["sha256"]
    assert db.scalars(select(AuditLog).where(AuditLog.action == "backup")).one().row_id == b["id"]


def test_list_star_and_bad_ids(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    a = take(client, h)
    b = take(client, h)
    listed = client.get(f"{API}/backups").json()
    assert [x["id"] for x in listed["items"]] == [b["id"], a["id"]]  # newest first
    assert listed["keep_days"] == 30
    r = client.post(f"{API}/backups/{a['id']}/star", headers=h, json={"starred": True})
    assert r.status_code == 200 and r.json()["starred"] is True
    assert client.get(f"{API}/backups").json()["items"][1]["starred"] is True
    for bad in ("..%2F..%2Fetc%2Fpasswd", "nope", "manual-20261111-000000-zzzzzz"):
        assert client.post(f"{API}/backups/{bad}/star", headers=h, json={"starred": True}).status_code == 404


def test_prune_keeps_30_days_and_starred_ones() -> None:
    d = get_settings().backup_dir
    now = datetime.now(UTC)

    def fake(bid: str, days: int, starred: bool) -> None:
        (d / f"{bid}.dump").write_bytes(b"PGDMP")
        (d / f"{bid}.json").write_text(
            json.dumps(
                {
                    "id": bid,
                    "file": f"{bid}.dump",
                    "kind": "nightly",
                    "starred": starred,
                    "created_at": (now - timedelta(days=days)).isoformat(),
                    "size": 5,
                    "sha256": "x",
                    "alembic_revision": "0018",
                    "row_counts": {},
                    "by": None,
                }
            )
        )

    fake("nightly-20261001-010000-aaaaaa", 41, False)
    fake("nightly-20261002-010000-bbbbbb", 40, True)
    fake("nightly-20261110-010000-cccccc", 2, False)
    gone = backups.prune(now)
    assert gone == ["nightly-20261001-010000-aaaaaa"]
    assert not (d / "nightly-20261001-010000-aaaaaa.dump").exists()
    assert not (d / "nightly-20261001-010000-aaaaaa.json").exists()
    assert {b.id for b in backups.listing()} == {
        "nightly-20261002-010000-bbbbbb",
        "nightly-20261110-010000-cccccc",
    }


def test_check_passes_on_a_healthy_database_with_a_fresh_backup(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    take(client, h)
    items = check(client, h)
    assert set(items) >= {"alembic", "constraints", "orphans", "rows", "size", "backup"}
    assert {k: v["status"] for k, v in items.items()} == {k: "ok" for k in items}
    assert "assets" in items["rows"]["detail"]


def test_check_fails_without_a_backup(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    items = check(client, h)
    assert items["backup"]["status"] == "fail"


def test_check_warns_about_an_old_backup(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    b = take(client, h)
    m = get_settings().backup_dir / (b["id"] + ".json")
    data = json.loads(m.read_text())
    data["created_at"] = (datetime.now(UTC) - timedelta(hours=27)).isoformat()
    m.write_text(json.dumps(data))
    assert check(client, h)["backup"]["status"] == "warn"


def test_check_finds_orphans(client: TestClient, db: Session) -> None:
    """A deleted device that still holds a place on a floor (written behind the app's back)."""
    from app.models import Floor
    from tests.seeds.floor1 import seed_floor1

    seed_floor1(db)
    floor = db.scalars(select(Floor)).first()
    assert floor is not None
    h = admin(client, db)
    take(client, h)
    a = new_asset(client, h, name="ผี", type_code="pc")
    assert (
        place(client, h, a["id"], mode="floor", version=0, floor_id=str(floor.id), x_m=1, y_m=1).status_code
        == 200
    )
    gone = db.get(Asset, a["id"])
    assert gone is not None
    gone.deleted_at = datetime.now(UTC)
    db.commit()
    item = check(client, h)["orphans"]
    assert item["status"] == "warn"
    assert "1" in item["detail"]


def test_backup_failure_is_reported(client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    h = admin(client, db)
    monkeypatch.setattr(backups, "PG_DUMP", "/nonexistent/pg_dump")
    r = client.post(f"{API}/backups", headers=h)
    assert r.status_code == 500 and r.json()["error"]["code"] == "BACKUP_FAILED"
    left = [p for p in get_settings().backup_dir.rglob("*") if p.is_file()]
    assert left == []  # nothing half-written left behind


def test_nightly_command_backs_up_and_prunes(
    db: Session, monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    """What deploy/backup.sh runs at 01:00 — pointed at the test database here."""
    from app.dbops import __main__ as cli

    engine = db.get_bind().engine
    monkeypatch.setattr(cli, "get_engine", lambda: engine)
    assert cli.main(["backup", "--kind", "nightly", "--prune"]) == 0
    made = backups.listing()
    assert len(made) == 1 and made[0].kind == "nightly"
    assert made[0].id in capsys.readouterr().out
    monkeypatch.setattr(backups, "PG_DUMP", "/nonexistent/pg_dump")
    assert cli.main(["backup"]) == 1
