from collections.abc import Iterator

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.db import get_db
from app.main import app


def test_health_ok_when_db_reachable(client: TestClient) -> None:
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.json() == {
        "status": "ok",
        "db": "ok",
        "maintenance": False,
        "version": "dev",
        "git_sha": "",
        "release": "dev",
    }


def test_health_names_the_release_that_runs(client: TestClient, tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    from app import version

    f = tmp_path / "VERSION"
    f.write_text('{"version": "v2026.12.05", "git_sha": "7c76346"}')
    monkeypatch.setattr(version, "VERSION_FILE", f)
    version.current.cache_clear()
    try:
        body = client.get("/api/v1/health").json()
        assert body["version"] == body["release"] == "v2026.12.05"
    finally:
        version.current.cache_clear()


def test_health_503_when_db_unreachable() -> None:
    dead = create_engine(
        "postgresql+psycopg://nobody:x@127.0.0.1:1/none", connect_args={"connect_timeout": 1}
    )

    def _db() -> Iterator[Session]:
        with Session(dead) as s:
            yield s

    app.dependency_overrides[get_db] = _db
    try:
        r = TestClient(app).get("/api/v1/health")
    finally:
        app.dependency_overrides.clear()
    assert r.status_code == 503
    body = r.json()
    assert body == {
        "status": "degraded",
        "db": "error",
        "maintenance": False,
        "version": "dev",
        "git_sha": "",
        "release": "dev",
    }
    assert "password" not in r.text and "nobody" not in r.text  # no connection details leaked


def test_branding_is_public_and_comes_from_settings(client: TestClient) -> None:
    r = client.get("/api/v1/branding")
    assert r.status_code == 200
    assert r.json() == {"app_name": "Stand-ALone IT Ops", "company_name": "My Company · IT"}
