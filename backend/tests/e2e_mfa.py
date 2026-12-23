"""For frontend/e2e/mfa.spec.ts (SPEC §19.10), on the *test* database only:

    uv run python -m tests.e2e_mfa user   # the account "mfa1" (IT Operator), 2FA off, ready to sign in

Refuses any database whose name does not end in _test.
"""

import sys

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.auth.passwords import hash_password
from app.config import get_settings
from app.models import User
from app.services import mfa

USERNAME = "mfa1"
PASSWORD = "Mfa-E2E-Only-Pass-7"  # test database only


def main(cmd: str) -> int:
    url = get_settings().test_database_url
    if not url or not url.rsplit("/", 1)[-1].split("?")[0].endswith("_test"):
        print("TEST_DATABASE_URL must point at a database whose name ends with _test", file=sys.stderr)
        return 2
    if cmd != "user":
        return 2
    with Session(create_engine(url)) as db:
        u = db.scalar(select(User).where(User.username == USERNAME))
        if u is None:
            u = User(username=USERNAME, display_name="ทดสอบ 2FA", role="it_operator")
            db.add(u)
        u.password_hash, u.must_change_password, u.is_active = hash_password(PASSWORD), False, True
        db.flush()
        mfa.reset(db, u, actor_id=None, via="e2e")  # every run starts with 2FA off
        db.commit()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1] if len(sys.argv) > 1 else ""))
