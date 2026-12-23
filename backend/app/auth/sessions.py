import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import User, UserSession

COOKIE_NAME = "itops_session"
IDLE_TIMEOUT = timedelta(hours=8)
ABSOLUTE_TIMEOUT = timedelta(hours=24)
TOUCH_EVERY = timedelta(seconds=60)


def _now() -> datetime:
    return datetime.now(UTC)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(
    db: Session, user: User, ip: str | None, user_agent: str | None
) -> tuple[str, UserSession]:
    token = secrets.token_urlsafe(32)
    now = _now()
    s = UserSession(
        id=token_hash(token),
        user_id=user.id,
        csrf_token=secrets.token_urlsafe(32),
        expires_at=now + ABSOLUTE_TIMEOUT,
        last_seen_at=now,
        ip=ip,
        user_agent=(user_agent or "")[:256] or None,
    )
    db.add(s)
    return token, s


def load_session(db: Session, token: str) -> UserSession | None:
    """Return the live session for a cookie token; expired sessions are deleted."""
    s = db.get(UserSession, token_hash(token))
    if s is None:
        return None
    now = _now()
    if s.expires_at <= now or s.last_seen_at + IDLE_TIMEOUT <= now:
        db.delete(s)
        db.commit()
        return None
    if now - s.last_seen_at >= TOUCH_EVERY:
        s.last_seen_at = now
        db.commit()
    return s


def revoke(db: Session, s: UserSession) -> None:
    db.delete(s)


def revoke_others(db: Session, user_id: object, keep_id: str) -> None:
    db.execute(delete(UserSession).where(UserSession.user_id == user_id, UserSession.id != keep_id))


def purge_expired(db: Session) -> int:
    now = _now()
    ids = db.scalars(
        select(UserSession.id).where(
            (UserSession.expires_at <= now) | (UserSession.last_seen_at <= now - IDLE_TIMEOUT)
        )
    ).all()
    if ids:
        db.execute(delete(UserSession).where(UserSession.id.in_(ids)))
    return len(ids)
