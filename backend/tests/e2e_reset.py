"""Reset the *test* database for the Playwright e2e run: empty it, seed floor 1, add the e2e user.

    uv run python -m tests.e2e_reset

Never touches the real database: it only uses TEST_DATABASE_URL and refuses names not ending in _test.
"""

import os
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.auth.passwords import hash_password
from app.config import get_settings
from app.dbops import verify
from app.models import User
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets
from tests.tables import RESET

E2E_USER = "e2e"
E2E_PASSWORD = "E2E-Only-Test-Pass-1"  # test database only


def main() -> int:
    url = get_settings().test_database_url
    if not url or not url.rsplit("/", 1)[-1].endswith("_test"):
        print("TEST_DATABASE_URL must point at a database whose name ends with _test", file=sys.stderr)
        return 2
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "head")
    # copies a restore or verify left of the test database (the restore e2e keeps one aside, as designed)
    name = url.rsplit("/", 1)[-1].split("?")[0]
    admin = create_engine(make_url(url).set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        for left in c.exec_driver_sql(
            "SELECT datname FROM pg_database WHERE datname LIKE %s", (f"{name}\\_%",)
        ).scalars():
            verify.drop(c, left)  # not WITH (FORCE): see verify.END_CLIENTS
    admin.dispose()
    eng = create_engine(url)
    with eng.begin() as c:
        c.exec_driver_sql(RESET)
    with Session(eng) as db:
        seed_floor1(db)
        seed_floor1_assets(db)
        db.add(
            User(
                username=E2E_USER,
                display_name="E2E Tester",
                role="admin",
                password_hash=hash_password(E2E_PASSWORD),
                must_change_password=False,
            )
        )
        db.commit()
    eng.dispose()
    name = url.rsplit("/", 1)[-1]
    print(f"e2e database ready ({name}), uploads in {os.environ.get('UPLOAD_DIR', '(default)')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
