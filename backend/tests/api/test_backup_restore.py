"""Restore the whole database from a backup (SPEC §16.11 ข, P6.12c part 2) — the test database only.

Never over the live database: back up the current state first, restore into `<db>_restore_<ts>` and check it
like a verify, then maintenance mode (writes get 503, monitoring pauses), then rename the live database to
`<db>_prev_<ts>` and the new one into its place. Any failure puts everything back. Old copies go after 7 days.
"""

import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.config import get_settings
from app.dbops import backups, jobs, maintenance, restore, verify
from app.models import Asset, AuditLog
from tests.api.test_placement import new_asset
from tests.api.test_users_admin import admin
from tests.factories import PASSWORD

API = "/api/v1/admin"


def databases(engine: Engine, like: str) -> list[str]:
    with engine.connect() as c:
        return list(
            c.scalars(text("SELECT datname FROM pg_database WHERE datname LIKE :p ORDER BY 1"), {"p": like})
        )


@pytest.fixture(autouse=True)
def clean(engine: Engine) -> Iterator[None]:
    for f in get_settings().backup_dir.rglob("*"):
        if f.is_file():
            f.unlink()
    yield
    maintenance.off()
    base = engine.url.database or ""
    e = create_engine(engine.url.set(database="postgres"), poolclass=NullPool, isolation_level="AUTOCOMMIT")
    with e.connect() as c:
        for name in c.scalars(
            text("SELECT datname FROM pg_database WHERE datname LIKE :p"), {"p": f"{base}\\_%"}
        ):
            verify.drop(c, name)
    e.dispose()
    engine.dispose()  # connections to the old database are gone


def names(engine: Engine) -> set[str]:
    engine.dispose()
    with Session(engine) as s:
        return set(s.scalars(select(Asset.name).where(Asset.deleted_at.is_(None))))


def test_restore_brings_back_the_backup_and_keeps_the_old_database_aside(
    client: TestClient, db: Session, engine: Engine
) -> None:
    h = admin(client, db)
    # the restore e2e keeps its own _prev_ copy until the next e2e reset: count only the one made here
    before = set(databases(engine, f"{engine.url.database}\\_prev\\_%"))
    new_asset(client, h, name="ก่อน backup", type_code="pc")
    b = backups.create(engine, "manual")
    new_asset(client, h, name="หลัง backup", type_code="pc")
    db.close()
    job = restore.run(engine.url, b.id, jobs.new("restore", b.id, by="Boss").id)
    assert job.state == "ok", [(s.key, s.status, s.detail) for s in job.steps]
    assert [s.key for s in job.steps] == [
        "pre-backup",
        "schema",
        "sha256",
        "restore",
        "rows",
        "maintenance",
        "swap",
        "live",
    ]
    assert names(engine) == {"ก่อน backup"}  # the database is the backup again
    base = engine.url.database
    assert len(set(databases(engine, f"{base}\\_prev\\_%")) - before) == 1  # the old one, kept for 7 days
    assert databases(engine, f"{base}\\_restore\\_%") == []
    assert any(x.kind == "pre-restore" for x in backups.listing())  # what was there before is backed up
    assert maintenance.current() is None
    with Session(engine) as s:
        row = s.scalars(select(AuditLog).where(AuditLog.action == "db_restore")).one()
    assert row.row_id == b.id
    diff = row.diff or {}  # D3.4: how long the system was being restored (RTO evidence)
    assert diff["size_bytes"] == b.size and 0 < diff["restore_seconds"] <= diff["total_seconds"]


def test_a_bad_file_stops_before_anything_changes(client: TestClient, db: Session, engine: Engine) -> None:
    h = admin(client, db)
    b = backups.create(engine, "manual")
    new_asset(client, h, name="ยังอยู่", type_code="pc")
    with (backups.folder() / b.file).open("ab") as f:
        f.write(b"x")
    db.close()
    job = restore.run(engine.url, b.id, jobs.new("restore", b.id).id)
    assert job.state == "failed"
    assert next(s for s in job.steps if s.key == "sha256").status == "fail"
    assert "ยังอยู่" in names(engine)
    base = engine.url.database
    assert databases(engine, f"{base}\\_%") == []
    assert maintenance.current() is None


def test_a_failed_swap_puts_the_live_database_back(
    client: TestClient, db: Session, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    h = admin(client, db)
    b = backups.create(engine, "manual")
    new_asset(client, h, name="ต้องอยู่ต่อ", type_code="pc")
    db.close()

    def broken(c: object, new: str, live: str) -> None:
        raise RuntimeError("disk full")

    monkeypatch.setattr(
        restore, "_move_in", broken
    )  # the live one is moved aside, the new one fails to move in
    job = restore.run(engine.url, b.id, jobs.new("restore", b.id).id)
    assert job.state == "failed"
    assert next(s for s in job.steps if s.key == "swap").status == "fail"
    assert "ต้องอยู่ต่อ" in names(engine)  # the live database is back under its name, unchanged
    base = engine.url.database
    assert databases(engine, f"{base}\\_%") == []
    assert maintenance.current() is None


def test_a_database_is_dropped_with_its_open_sessions_ended(engine: Engine) -> None:
    """No WITH (FORCE) (it fails on autovacuum, see verify.END_CLIENTS), yet a held session still ends."""
    name = f"{engine.url.database}_drop"
    verify.create_db(engine.url, name)
    held = create_engine(engine.url.set(database=name), poolclass=NullPool).connect()
    try:
        verify.drop_db(engine.url, name)
        assert databases(engine, name) == []
    finally:
        held.invalidate()
    assert "backend_type = 'client backend'" in verify.END_CLIENTS  # never a server process (autovacuum)


def test_a_backup_of_another_schema_version_is_refused(
    client: TestClient, db: Session, engine: Engine
) -> None:
    admin(client, db)
    b = backups.create(engine, "manual")
    b.alembic_revision = "0000"
    backups._write_manifest(b)  # noqa: SLF001
    db.close()
    job = restore.run(engine.url, b.id, jobs.new("restore", b.id).id)
    assert job.state == "failed"
    assert next(s for s in job.steps if s.key == "schema").status == "fail"


def test_old_copies_go_after_seven_days(engine: Engine) -> None:
    base = engine.url.database or ""
    e = create_engine(engine.url.set(database="postgres"), poolclass=NullPool, isolation_level="AUTOCOMMIT")
    old = f"{base}_prev_{(datetime.now(UTC) - timedelta(days=8)):%Y%m%d%H%M%S}"
    new = f"{base}_prev_{datetime.now(UTC):%Y%m%d%H%M%S}"
    with e.connect() as c:
        for n in (old, new):
            c.execute(text(f'CREATE DATABASE "{n}"'))
    e.dispose()
    assert restore.prune_old(engine.url) == [old]
    assert databases(engine, f"{base}\\_prev\\_%") == [new]


def test_maintenance_mode_refuses_writes_but_not_reads(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    maintenance.on("restore-20261113-000000-abcdef")
    try:
        r = client.post("/api/v1/assets", headers=h, json={"name": "x", "type_code": "pc"})
        assert r.status_code == 503 and r.json()["error"]["code"] == "MAINTENANCE"
        assert client.get("/api/v1/assets").status_code == 200
        assert client.get("/api/v1/health").json()["maintenance"] is True
    finally:
        maintenance.off()
    assert client.get("/api/v1/health").json()["maintenance"] is False


def test_restore_needs_the_backup_name_typed_and_the_admin_password(
    client: TestClient, db: Session, engine: Engine
) -> None:
    h = admin(client, db)
    b = backups.create(engine, "manual")
    url = f"{API}/backups/{b.id}/restore"
    assert client.post(url, headers=h, json={"confirm": "x", "password": PASSWORD}).status_code == 422
    wrong = client.post(url, headers=h, json={"confirm": b.id, "password": "wrong-password-1"})
    assert wrong.status_code == 403 and wrong.json()["error"]["code"] == "BAD_PASSWORD"
    r = client.post(url, headers=h, json={"confirm": b.id, "password": PASSWORD})
    assert r.status_code == 202, r.text
    job_id = r.json()["id"]
    db.close()
    deadline, state = time.monotonic() + 120, r.json()["state"]
    while state in ("queued", "running") and time.monotonic() < deadline:
        time.sleep(0.5)
        state = jobs.get(job_id).state
    assert state == "ok", jobs.get(job_id).steps


def test_only_admin_may_restore(client: TestClient, db: Session, engine: Engine) -> None:
    from tests.api.test_checks import signed_in

    b = backups.create(engine, "manual")
    h = signed_in(client, db, "it_system")
    r = client.post(f"{API}/backups/{b.id}/restore", headers=h, json={"confirm": b.id, "password": PASSWORD})
    assert r.status_code == 403


def test_monitoring_pauses_while_the_database_is_swapped(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    from app.monitor import scheduler as sched

    s = sched.Scheduler(lambda: Session(engine), jitter=lambda interval: 0.0)
    rounds: list[int] = []

    async def counted() -> int:
        rounds.append(1)
        return 0

    monkeypatch.setattr(s, "run_once", counted)
    monkeypatch.setattr(sched, "TICK_S", 0.01)

    async def go() -> None:
        stop = asyncio.Event()
        task = asyncio.create_task(s.run_forever(stop))
        await asyncio.sleep(0.1)
        stop.set()
        await task

    maintenance.on("restore-20261113-000000-abcdef")
    try:
        asyncio.run(go())
        assert rounds == []  # nothing probed while the database is being swapped
    finally:
        maintenance.off()
    asyncio.run(go())
    assert rounds  # back to work afterwards
