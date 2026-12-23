"""Verify a backup (SPEC §16.11 ข, P6.12c): the file is intact (sha256), it restores into a temporary
database, and every table has the rows the manifest says — then the temporary database is gone.

Runs as its own process (`python -m app.dbops verify`), followed through `GET /admin/jobs/{id}`.
Only the test database is ever dumped or restored here.
"""

import json
import time
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.dbops import backups, jobs, verify
from app.models import AuditLog
from tests.api.test_placement import new_asset
from tests.api.test_users_admin import admin

API = "/api/v1/admin"


@pytest.fixture(autouse=True)
def empty_backup_dir() -> None:
    for f in get_settings().backup_dir.rglob("*"):
        if f.is_file():
            f.unlink()


def temp_dbs(engine: Engine) -> list[str]:
    with engine.connect() as c:
        return list(c.scalars(text("SELECT datname FROM pg_database WHERE datname LIKE '%\\_verify%'")))


def test_a_good_backup_restores_with_every_row_and_leaves_nothing_behind(
    client: TestClient, db: Session, engine: Engine
) -> None:
    h = admin(client, db)
    new_asset(client, h, name="PC", type_code="pc")
    b = backups.create(engine, "manual")
    job = jobs.new("verify", b.id, by="Boss")
    result = verify.run(engine.url, b.id, job.id)
    assert result.state == "ok", result.steps
    assert [s.key for s in result.steps] == ["sha256", "restore", "rows", "cleanup"]
    assert all(s.status == "ok" for s in result.steps)
    assert verify.verify_name(engine.url.database or "") == "standalone_test_verify"
    assert temp_dbs(engine) == []
    assert jobs.get(job.id).state == "ok"  # what the page reads


def test_a_verify_says_how_long_the_restore_took(client: TestClient, db: Session, engine: Engine) -> None:
    """D3.4 (§53.4): the weekly verify is the RTO evidence: restore time, whole run, backup size."""
    admin(client, db)
    b = backups.create(engine, "manual")
    result = verify.run(engine.url, b.id, jobs.new("verify", b.id).id)
    assert result.state == "ok", result.steps
    assert "วินาที" in result.steps[1].detail
    with Session(engine) as s:
        diff = s.scalars(select(AuditLog).where(AuditLog.action == "backup_verify")).one().diff or {}
    assert diff["state"] == "ok" and diff["size_bytes"] == b.size
    assert 0 < diff["restore_seconds"] <= diff["total_seconds"]


def test_a_changed_file_fails_at_the_checksum(client: TestClient, db: Session, engine: Engine) -> None:
    admin(client, db)
    b = backups.create(engine, "manual")
    with (backups.folder() / b.file).open("ab") as f:
        f.write(b"x")
    result = verify.run(engine.url, b.id, jobs.new("verify", b.id).id)
    assert result.state == "failed"
    assert result.steps[0].key == "sha256" and result.steps[0].status == "fail"
    assert temp_dbs(engine) == []


def test_missing_rows_fail_and_the_temporary_database_is_still_dropped(
    client: TestClient, db: Session, engine: Engine
) -> None:
    admin(client, db)
    b = backups.create(engine, "manual")
    path = backups.folder() / f"{b.id}.json"
    m: dict[str, Any] = json.loads(path.read_text())
    m["row_counts"]["users"] = m["row_counts"]["users"] + 5  # the manifest promised more than the file holds
    path.write_text(json.dumps(m))
    result = verify.run(engine.url, b.id, jobs.new("verify", b.id).id)
    assert result.state == "failed"
    rows = next(s for s in result.steps if s.key == "rows")
    assert rows.status == "fail" and "users" in rows.detail
    assert temp_dbs(engine) == []


def test_admin_starts_a_verify_and_follows_it_to_the_end(
    client: TestClient, db: Session, engine: Engine
) -> None:
    h = admin(client, db)
    b = backups.create(engine, "manual")
    r = client.post(f"{API}/backups/{b.id}/verify", headers=h)
    assert r.status_code == 202, r.text
    job_id = r.json()["id"]
    state = r.json()["state"]
    deadline = time.monotonic() + 90
    while state in ("queued", "running") and time.monotonic() < deadline:
        time.sleep(0.5)
        state = client.get(f"{API}/jobs/{job_id}").json()["state"]
    body = client.get(f"{API}/jobs/{job_id}").json()
    assert state == "ok", body
    assert body["backup_id"] == b.id and body["kind"] == "verify" and body["by"] == "Boss"
    db.expire_all()
    actions = set(db.scalars(select(AuditLog.action)))
    assert {"backup_verify_start", "backup_verify"} <= actions
    assert client.get(f"{API}/jobs/not-a-job").status_code == 404
    assert client.post(f"{API}/backups/nope/verify", headers=h).status_code == 404


def test_only_admin(client: TestClient, db: Session, engine: Engine) -> None:
    from tests.api.test_checks import signed_in

    b = backups.create(engine, "manual")
    h = signed_in(client, db, "it_system")
    assert client.post(f"{API}/backups/{b.id}/verify", headers=h).status_code == 403
    assert client.get(f"{API}/jobs/whatever").status_code == 403


def test_with_a_key_file_the_backup_is_encrypted_and_still_verifies(
    client: TestClient, db: Session, engine: Engine, tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """SPEC §31.5 (AR.7): pg_dump streams into the encrypted file; verify decrypts it into pg_restore."""
    from app.dbops import keys

    monkeypatch.setattr(get_settings(), "keys_file", tmp_path / "keys.json")
    keys.init()
    h = admin(client, db)
    new_asset(client, h, name="PC-ENC-7731", type_code="pc")
    b = backups.create(engine, "manual")
    raw = (backups.folder() / b.file).read_bytes()
    assert b.encrypted and raw[:4] == b"VKF1" and b"PGDMP" not in raw and b"PC-ENC-7731" not in raw
    assert json.loads((backups.folder() / f"{b.id}.json").read_text())["encrypted"] is True
    result = verify.run(engine.url, b.id, jobs.new("verify", b.id).id)
    assert result.state == "ok", result.steps
    assert temp_dbs(engine) == []
    keys.rotate(db)  # the dump's header moves to key 2 and its manifest follows
    keys.retire(db, 1)
    assert verify.run(engine.url, b.id, jobs.new("verify", b.id).id).state == "ok"

    (tmp_path / "keys.json").unlink()  # the key is gone: the file cannot be read, and it says so
    keys.init()
    failed = verify.run(engine.url, b.id, jobs.new("verify", b.id).id)
    assert failed.state == "failed" and "ถอดรหัส" in " ".join(s.detail for s in failed.steps)
