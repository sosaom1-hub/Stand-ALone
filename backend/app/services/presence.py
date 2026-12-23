"""Who is online and where.

Presence rides on the session: every tab reports its page (and floor) every 60 s while visible, which also
stamps `last_seen_at`. Active = seen within 5 minutes, idle = 5–30 minutes, older = not shown. Someone with
several tabs or devices shows once, from the session seen most recently. No IP or user agent here.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import Floor, User, UserSession

ACTIVE = timedelta(minutes=5)
IDLE = timedelta(minutes=30)
VIEWS = ("dashboard", "floor", "users", "import", "reports", "history", "database")
State = Literal["active", "idle"]


def state_of(last_seen: datetime | None, now: datetime | None = None) -> State | None:
    if last_seen is None:
        return None
    age = (now or datetime.now(UTC)) - last_seen
    return "active" if age < ACTIVE else "idle" if age < IDLE else None


def report(db: Session, s: UserSession, view: str, floor_id: uuid.UUID | None) -> None:
    """This tab is on `view` (and `floor_id` when the view is a floor). Counts as activity."""
    if view != "floor":
        floor_id = None
    if floor_id is not None and db.get(Floor, floor_id) is None:
        raise ApiError(422, "UNKNOWN_FLOOR", "ไม่พบชั้นนี้")
    s.presence_view = view
    s.presence_floor_id = floor_id
    s.last_seen_at = datetime.now(UTC)
    db.commit()


def online(db: Session) -> list[dict[str, object]]:
    now = datetime.now(UTC)
    newest = (
        select(
            UserSession.user_id,
            UserSession.last_seen_at,
            UserSession.presence_view,
            UserSession.presence_floor_id,
        )
        .where(UserSession.last_seen_at > now - IDLE)
        .ext(distinct_on(UserSession.user_id))
        .order_by(UserSession.user_id, UserSession.last_seen_at.desc())
        .subquery()
    )
    rows = db.execute(
        select(
            User.id,
            User.display_name,
            User.role,
            newest.c.last_seen_at,
            newest.c.presence_view,
            newest.c.presence_floor_id,
            Floor.name,
        )
        .join(newest, newest.c.user_id == User.id)
        .outerjoin(Floor, Floor.id == newest.c.presence_floor_id)
        .where(User.is_active)
    ).all()
    out = [
        {
            "user_id": uid,
            "display_name": name,
            "role": role,
            "state": state_of(seen, now),
            "view": view,
            "floor_id": fid,
            "floor_name": fname,
            "last_seen_at": seen,
        }
        for uid, name, role, seen, view, fid, fname in rows
    ]
    out.sort(key=lambda r: (r["state"] != "active", str(r["display_name"]).casefold()))
    return out
