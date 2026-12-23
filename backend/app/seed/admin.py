import secrets

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth import va
from app.auth.passwords import hash_password
from app.models import User, UserSession


class AdminExistsError(Exception):
    pass


class UserNotFoundError(Exception):
    pass


def create_admin(
    db: Session, username: str, display_name: str = "ผู้ดูแลระบบ", password: str | None = None
) -> str:
    """Create an admin. Without `password` a random one is generated.

    Either way the account must change its password at first login, so a shared default
    (or one that appeared in a terminal) never stays valid. Returns the initial password.
    """
    username = username.strip().lower()
    if username.startswith(va.PREFIX):
        raise ValueError("va- names are kept for `dbops va-accounts`")
    if db.scalar(select(User).where(User.username == username)):
        raise AdminExistsError(username)
    password = password or secrets.token_urlsafe(18)
    user = User(
        username=username,
        display_name=display_name,
        role="admin",
        password_hash=hash_password(password),
        must_change_password=True,
    )
    db.add(user)
    db.flush()
    audit(db, "created", "users", row_id=user.id, diff={"username": username, "role": "admin", "via": "seed"})
    db.commit()
    return password


def reset_password(db: Session, username: str, password: str, force_change: bool = True) -> None:
    """Operator reset from the server console: unlock, set password, sign out everywhere.

    `force_change=False` keeps the password as-is (no change prompt at next login) —
    an explicit operator choice, recorded in the audit log.
    """
    username = username.strip().lower()
    user = db.scalar(select(User).where(User.username == username))
    if user is None:
        raise UserNotFoundError(username)
    user.password_hash = hash_password(password)
    user.must_change_password = force_change
    user.failed_logins = 0
    user.locked_until = None
    db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    audit(
        db,
        "password_reset",
        "users",
        row_id=user.id,
        diff={"username": username, "via": "seed", "force_change": force_change},
    )
    db.commit()
