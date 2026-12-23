import os
import tempfile
from collections.abc import Iterator
from pathlib import Path

import pytest

os.environ["COOKIE_SECURE"] = "false"
# the live backend/.env may switch these on (real LAN use); tests start from the defaults
os.environ["PUBLIC_URL"] = ""
os.environ["ALERT_MAILBOX"] = "it@example.com"
os.environ["UPLOAD_DIR"] = tempfile.mkdtemp(prefix="itops-uploads-")
os.environ["IMPORT_DIR"] = tempfile.mkdtemp(prefix="itops-imports-")
os.environ["BACKUP_DIR"] = tempfile.mkdtemp(prefix="itops-backups-")
# never the live key file (backups would come out encrypted); key tests monkeypatch their own path
os.environ["KEYS_FILE"] = str(Path(tempfile.mkdtemp(prefix="itops-keys-")) / "keys.json")

# Guard (2026-12-11): inside pytest, DATABASE_URL *is* the test database - so get_engine() and any CLI main()
# a test calls can never reach the live one (a test once called `dbops main()` and hit standalone).
from app.config import get_settings  # noqa: E402 - config only, no engine yet


def _db_name(url: str) -> str:
    return url.rsplit("/", 1)[-1].split("?", 1)[0]


_TEST_URL = get_settings().test_database_url or ""
if not _db_name(_TEST_URL).endswith("_test"):
    raise pytest.UsageError(
        f"TEST_DATABASE_URL must name a database ending in _test, got {_db_name(_TEST_URL)!r}"
    )
os.environ["DATABASE_URL"] = _TEST_URL
get_settings.cache_clear()

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import Engine, create_engine  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.db import get_db, get_engine  # noqa: E402
from app.main import app  # noqa: E402
from tests.tables import RESET  # noqa: E402

ALEMBIC_INI = str(Path(__file__).resolve().parent.parent / "alembic.ini")


@pytest.fixture(scope="session", autouse=True)
def _only_the_test_database() -> None:
    """Before any test: no engine or settings cached from before the guard, and both point at *_test."""
    get_settings.cache_clear()
    get_engine.cache_clear()
    url = get_settings().database_url
    if url != _TEST_URL or not _db_name(url).endswith("_test"):
        pytest.fail(f"DATABASE_URL is not the test database ({_db_name(url)!r})", pytrace=False)


@pytest.fixture(scope="session")
def test_db_url() -> str:
    url = get_settings().test_database_url
    if not url:
        pytest.fail("TEST_DATABASE_URL is not set in backend/.env")
    # Guard: never run tests against the real database.
    if not url.rsplit("/", 1)[-1].endswith("_test"):
        pytest.fail(f"Refusing to run tests: database name must end with _test ({url.rsplit('/', 1)[-1]})")
    return url


def alembic_config(url: str) -> Config:
    cfg = Config(ALEMBIC_INI)
    cfg.set_main_option("sqlalchemy.url", url)
    return cfg


@pytest.fixture(scope="session")
def engine(test_db_url: str) -> Iterator[Engine]:
    command.upgrade(alembic_config(test_db_url), "head")
    eng = create_engine(test_db_url, pool_pre_ping=True)
    # The e2e run shares this database and leaves its data behind; the first test must not see it.
    with eng.begin() as c:
        c.exec_driver_sql(RESET)
    yield eng
    eng.dispose()


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    def _db() -> Iterator[Session]:
        with Session(engine) as s:
            yield s

    app.dependency_overrides[get_db] = _db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def db(engine: Engine) -> Iterator[Session]:
    with Session(engine) as s:
        yield s


@pytest.fixture(autouse=True)
def _clean(request: pytest.FixtureRequest) -> Iterator[None]:
    yield
    if "engine" in request.fixturenames:
        eng: Engine = request.getfixturevalue("engine")
        with eng.begin() as c:
            c.exec_driver_sql(RESET)
