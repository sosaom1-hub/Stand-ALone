"""`python -m app.dbops va-accounts`: one time-limited account per role for a VA test on staging.

Each run sets a new random password (printed once, never stored or audited) and the end date (23:59:59
Bangkok time, at most 30 days ahead). `--expire` closes every va-* account now and ends their sessions.
"""

import secrets
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth.passwords import hash_password
from app.auth.permissions import ROLES
from app.auth.va import PREFIX
from app.config import get_settings
from app.models import User, UserSession

TZ = ZoneInfo(get_settings().timezone)  # local time of the company (TIMEZONE in .env)
MAX_DAYS = 30


def create(
    db: Session, until: date, roles: list[str] | None = None, now: datetime | None = None
) -> dict[str, str]:
    now = now or datetime.now(UTC)
    end = datetime.combine(until, time(23, 59, 59), TZ).astimezone(UTC)
    if end <= now or end > now + timedelta(days=MAX_DAYS + 1):
        raise ValueError(f"--until must be a date from today to {MAX_DAYS} days ahead")
    made = {}
    for role in roles or list(ROLES):
        if role not in ROLES:
            raise ValueError(f"unknown role {role!r}")
        name = f"{PREFIX}{role}"
        password = secrets.token_urlsafe(18)
        u = db.scalar(select(User).where(User.username == name))
        if u is None:
            u = User(username=name, display_name=f"VA test ({role})", role=role)
            db.add(u)
        u.password_hash, u.expires_at, u.is_active = hash_password(password), end, True
        u.failed_logins, u.locked_until, u.must_change_password = 0, None, False
        db.flush()
        audit(
            db, "va_account_created", "users", row_id=u.id, diff={"username": name, "until": end.isoformat()}
        )
        made[name] = password
    db.commit()
    return made


def expire(db: Session, now: datetime | None = None) -> list[str]:
    now = now or datetime.now(UTC)
    users = list(db.scalars(select(User).where(User.username.startswith(PREFIX))))
    for u in users:
        u.expires_at = now
        db.execute(delete(UserSession).where(UserSession.user_id == u.id))
        audit(db, "va_account_expired", "users", row_id=u.id, diff={"username": u.username})
    db.commit()
    return [u.username for u in users]
