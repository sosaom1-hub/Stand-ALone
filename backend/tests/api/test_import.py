"""Importing FM-IT-01-01 (SPEC §16.20, DI.2): dry-run → commit, once, never overwriting."""

import io
from typing import Any

import openpyxl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.dbops import backups
from app.models import Asset, AssetEvent
from app.services import imports
from tests.api.test_auth import login
from tests.factories import make_user
from tests.unit.test_importer import book

API = "/api/v1/import"


def xlsx(sheets: dict[str, list[tuple[Any, ...]]]) -> bytes:
    wb = openpyxl.Workbook()
    first = True
    for name, rows in sheets.items():
        ws = wb.active if first else wb.create_sheet()
        assert ws is not None
        ws.title, first = name, False
        for r in rows:
            ws.append(list(r))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def signed_in(client: TestClient, db: Session, role: str = "it_system") -> dict[str, str]:
    make_user(db, role=role)
    return {"X-CSRF-Token": login(client)}


def dry_run(client: TestClient, h: dict[str, str], data: bytes, name: str = "FM-IT-01-01.xlsx") -> Any:
    return client.post(
        f"{API}/assets?dry_run=true",
        headers={**h, "X-Filename": name, "Content-Type": "application/octet-stream"},
        content=data,
    )


def count(db: Session, model: Any = Asset) -> int:
    return db.scalar(select(func.count()).select_from(model)) or 0


def test_dry_run_reports_and_writes_nothing(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    r = dry_run(client, h, xlsx(book()))
    assert r.status_code == 201, r.text
    job = r.json()
    assert job["status"] == "dry_run" and len(job["sha256"]) == 64
    assert [s["sheet"] for s in job["summary"]][:3] == ["USER Matrix", "PC", "PC Asset"]  # priority order
    assert job["summary"][0]["skipped_offsite"] == 1
    assert job["totals"]["create"] > 5 and job["totals"]["review"] >= 1
    keys = {i["key"]: i for i in job["items"]}
    assert keys["J4NN1B3"]["action"] == "create"
    assert keys["NOSITE1"]["action"] == "review"
    assert any(c["field"] == "hostname" for c in job["conflicts"])
    assert count(db) == 0
    assert client.get(f"{API}/{job['id']}", headers=h).json()["id"] == job["id"]


def test_commit_creates_assets_with_source_and_events(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    job = dry_run(client, h, xlsx(book())).json()
    r = client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": ["NOSITE1"]})
    assert r.status_code == 200, r.text
    done = r.json()
    assert done["status"] == "committed" and done["result"]["created"] == count(db)
    nb = db.scalars(select(Asset).where(Asset.serial_no == "J4NN1B3")).one()
    assert (nb.type_code, nb.hostname, nb.asset_code) == ("laptop", "CON-01", "IT2201-02-0002")
    assert nb.extra["source"][0] == {"sheet": "USER Matrix", "row": 4, "file_sha256": job["sha256"]}
    assert nb.extra["start_floor"] == 2
    assert db.scalars(select(Asset).where(Asset.serial_no == "102970")).one().is_asset is False
    lens = db.scalars(select(Asset).where(Asset.serial_no == "LENS1")).one()
    assert lens.extra["store"] is True and lens.type_code == "other"
    assert db.scalars(select(Asset).where(Asset.serial_no == "1422122023479")).one().type_code == "gpu"
    assert db.scalars(select(Asset).where(Asset.serial_no == "NOSITE1")).one()  # included by the person
    assert db.scalar(select(Asset).where(Asset.serial_no == "136445A0QN")) is None  # another site
    assert count(db, AssetEvent) == count(db)
    assert {e.kind for e in db.scalars(select(AssetEvent))} == {"imported"}
    again = client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": []})
    assert again.status_code == 409 and again.json()["error"]["code"] == "ALREADY_COMMITTED"


def test_same_file_twice_is_refused(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    data = xlsx(book())
    job = dry_run(client, h, data).json()
    client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": []})
    r = dry_run(client, h, data)
    assert r.status_code == 409 and r.json()["error"]["code"] == "ALREADY_IMPORTED"


def test_reimport_adds_only_new_serials_and_never_overwrites(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    first = dry_run(client, h, xlsx(book())).json()
    client.post(f"{API}/{first['id']}/commit", headers=h, json={"include": []})
    before = count(db)
    nb = db.scalars(select(Asset).where(Asset.serial_no == "J4NN1B3")).one()
    nb.hostname = "EDITED-IN-SYSTEM"  # the system is the master copy
    db.commit()
    sheets = book()
    sheets["Devices (คุมนอก)"].append(
        (None, 3, "Logitech", "K120", "Keyboard", "NEWKB1", None, None, "สำนักงานใหญ่")
    )
    job = dry_run(client, h, xlsx(sheets)).json()
    items = {i["key"]: i for i in job["items"]}
    assert items["NEWKB1"]["action"] == "create"
    assert items["J4NN1B3"]["action"] == "exists"
    assert {"field": "hostname", "system": "EDITED-IN-SYSTEM", "file": "CON-01"} in items["J4NN1B3"]["diffs"]
    client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": []})
    assert count(db) == before + 1
    db.expire_all()
    assert db.scalars(select(Asset).where(Asset.serial_no == "J4NN1B3")).one().hostname == "EDITED-IN-SYSTEM"
    assert db.scalars(select(Asset).where(Asset.serial_no == "NEWKB1")).one().type_code == "keyboard"


def test_a_failed_commit_writes_nothing(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    h = signed_in(client, db)
    job = dry_run(client, h, xlsx(book())).json()
    real = imports._create_asset
    calls = {"n": 0}

    def flaky(*a: Any, **kw: Any) -> Any:
        calls["n"] += 1
        if calls["n"] == 5:
            raise RuntimeError("disk full")
        return real(*a, **kw)

    monkeypatch.setattr(imports, "_create_asset", flaky)
    r = client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": []})
    assert r.status_code == 500 and r.json()["error"]["code"] == "IMPORT_FAILED"
    assert count(db) == 0 and count(db, AssetEvent) == 0
    assert client.get(f"{API}/{job['id']}", headers=h).json()["status"] == "dry_run"  # can try again


def test_bad_files_are_refused(client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    h = signed_in(client, db)
    r = dry_run(client, h, b"No.,Brand\n1,????? ????\n", "export.csv")
    assert r.status_code == 422 and r.json()["error"]["code"] == "NOT_XLSX"
    assert "CSV UTF-8" in r.json()["error"]["message"]
    monkeypatch.setattr(imports, "MAX_BYTES", 100)
    assert dry_run(client, h, xlsx(book())).status_code == 413
    r = client.post(f"{API}/assets?dry_run=false", headers=h, content=b"x")
    assert r.status_code == 422 and r.json()["error"]["code"] == "DRY_RUN_FIRST"


def test_problem_report_downloads_as_xlsx(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    job = dry_run(client, h, xlsx(book())).json()
    r = client.get(f"{API}/{job['id']}?format=xlsx", headers=h)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats")
    wb = openpyxl.load_workbook(io.BytesIO(r.content), read_only=True)
    assert {"สรุป", "ต้องตรวจ", "ค่าขัดกัน", "ปัญหา"} <= set(wb.sheetnames)


def test_only_admin_and_it_system_import(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, role="it_support")
    assert dry_run(client, h, xlsx(book())).status_code == 403


def test_commit_backs_up_the_database_first(client: TestClient, db: Session) -> None:
    """SPEC §16.20: a pg_dump is taken before any import writes (the real DB is never touched in tests)."""
    from app.config import get_settings

    h = signed_in(client, db)
    job = dry_run(client, h, xlsx(book())).json()
    r = client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": []})
    assert r.status_code == 200, r.text
    name = r.json()["result"]["backup"]
    dump = get_settings().backup_dir / name
    assert name.startswith("pre-import-") and dump.stat().st_size > 1000
    assert oct(dump.stat().st_mode & 0o777) == "0o600"
    assert dump.read_bytes()[:5] == b"PGDMP"  # pg_dump custom format


def test_no_backup_no_import(client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    h = signed_in(client, db)
    job = dry_run(client, h, xlsx(book())).json()
    monkeypatch.setattr(backups, "PG_DUMP", "/nonexistent/pg_dump")
    r = client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": []})
    assert r.status_code == 500 and r.json()["error"]["code"] == "BACKUP_FAILED"
    assert count(db) == 0


def test_demo_template_dry_runs_every_outcome_but_never_commits(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    r = client.get(f"{API}/template")
    assert r.status_code == 200 and "spreadsheetml" in r.headers["content-type"]
    assert "FM-IT-01-01-demo.xlsx" in r.headers["content-disposition"]
    job = dry_run(client, h, r.content, "FM-IT-01-01-demo.xlsx").json()
    t = job["totals"]
    assert t["create"] > 0 and t["review"] == 2 and t["skipped_offsite"] == 1 and t["skipped"] == 1
    assert t["errors"] == 1 and job["conflicts"] and any(i["store"] for i in job["items"])
    assert any(i["followups"] for i in job["items"])
    c = client.post(f"{API}/{job['id']}/commit", headers=h, json={"include": []})
    assert c.status_code == 422 and c.json()["error"]["code"] == "DEMO_FILE"
    assert count(db) == 0


def test_blank_template_has_the_sheets_and_no_rows(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    r = client.get(f"{API}/template", params={"kind": "blank"})
    assert r.status_code == 200 and "template" in r.headers["content-disposition"]
    job = dry_run(client, h, r.content).json()
    assert [s["sheet"] for s in job["summary"]][:2] == ["PC", "PC Asset"] and job["items"] == []


def test_template_needs_the_import_permission(client: TestClient, db: Session) -> None:
    assert client.get(f"{API}/template").status_code == 401
    signed_in(client, db, role="it_support")
    assert client.get(f"{API}/template").status_code == 403
