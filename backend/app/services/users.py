"""User management for Admins. Every change is audited; passwords never are."""

import secrets
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth import va
from app.auth.passwords import hash_password
from app.errors import ApiError
from app.models import User, UserSession
from app.schemas.users import UserAdminOut, UserCreate, UserUpdate
from app.services import mfa, sites
from app.services.common import not_found
from app.services.presence import state_of


def _temp_password() -> str:
    return secrets.token_urlsafe(12)  # 16 chars; must be changed at first login


def _get(db: Session, user_id: uuid.UUID) -> User:
    u = db.get(User, user_id)
    if u is None:
        raise not_found("ผู้ใช้")
    return u


def to_out(db: Session, u: User) -> UserAdminOut:
    seen = db.scalar(select(func.max(UserSession.last_seen_at)).where(UserSession.user_id == u.id))
    now = datetime.now(UTC)
    return UserAdminOut(
        id=u.id,
        username=u.username,
        display_name=u.display_name,
        email=u.email,
        role=u.role,
        is_active=u.is_active,
        must_change_password=u.must_change_password,
        auth_source=u.auth_source,
        locked=u.locked_until is not None and u.locked_until > now,
        last_login_at=u.last_login_at,
        last_seen_at=seen,
        presence=state_of(seen, now),
        created_at=u.created_at,
        site_ids=list(u.site_ids or []),
        mfa_enabled=mfa.enabled(u),
        backup_codes_left=mfa.status(db, u, now).backup_codes_left if mfa.enabled(u) else 0,
    )


def list_users(db: Session) -> list[UserAdminOut]:
    return [to_out(db, u) for u in db.scalars(select(User).order_by(User.username))]


def create(db: Session, body: UserCreate, actor: User) -> tuple[UserAdminOut, str]:
    # VA_ALLOW_IPS and expiry apply to va-*: only `dbops va-accounts` makes such accounts (§53.5)
    if body.username.startswith(va.PREFIX):
        raise ApiError(422, "RESERVED_USERNAME", "ชื่อที่ขึ้นต้นด้วย va- สงวนไว้สำหรับบัญชีทดสอบ VA")
    if db.scalar(select(User).where(User.username == body.username)):
        raise ApiError(409, "USERNAME_TAKEN", f"มีชื่อผู้ใช้ {body.username} อยู่แล้ว")
    temp = _temp_password()
    u = User(
        username=body.username,
        display_name=body.display_name,
        email=body.email,
        role=body.role,
        password_hash=hash_password(temp),
        must_change_password=True,
    )
    db.add(u)
    db.flush()
    audit(
        db,
        "created",
        "users",
        row_id=u.id,
        user_id=actor.id,
        diff={"username": u.username, "role": u.role, "display_name": u.display_name},
    )
    db.commit()
    db.refresh(u)
    return to_out(db, u), temp


def _active_admins(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(User).where(User.role == "admin", User.is_active)) or 0


def _local_admins(db: Session) -> int:
    q = (
        select(func.count())
        .select_from(User)
        .where(User.role == "admin", User.is_active, User.auth_source == "local")
    )
    return db.scalar(q) or 0


def update(db: Session, user_id: uuid.UUID, body: UserUpdate, actor: User) -> UserAdminOut:
    u = _get(db, user_id)
    changes: dict[str, Any] = body.model_dump(exclude_unset=True, exclude_none=True)
    demoting = "role" in changes and changes["role"] != "admin" and u.role == "admin"
    disabling = changes.get("is_active") is False and u.is_active
    new_role = "role" in changes and changes["role"] != u.role
    if (demoting or disabling) and u.role == "admin" and u.is_active and _active_admins(db) <= 1:
        raise ApiError(409, "LAST_ADMIN", "ต้องมีผู้ดูแลระบบ (Admin) ที่ใช้งานได้อย่างน้อย 1 คน")
    to_ad = changes.get("auth_source") == "ad"
    losing = (
        (to_ad or demoting or disabling) and u.auth_source == "local" and u.role == "admin" and u.is_active
    )
    if losing and _local_admins(db) <= 1:  # break-glass: keep 1 password admin
        raise ApiError(409, "BREAK_GLASS", "ต้องมี Admin ที่เข้าระบบด้วยรหัสผ่านในระบบอย่างน้อย 1 คน (บัญชีฉุกเฉิน)")
    if u.id == actor.id and (("role" in changes and changes["role"] != u.role) or disabling):
        raise ApiError(409, "SELF_CHANGE", "เปลี่ยน role หรือปิดบัญชีของตัวเองไม่ได้ ให้ Admin คนอื่นทำแทน")
    if "site_ids" in changes:  # open sites only, each once, kept as given
        changes["site_ids"] = list(dict.fromkeys(sites.live(db, x).id for x in changes["site_ids"]))
    before = {k: getattr(u, k) for k in changes}
    shown = {
        k: [str(x) for x in v] if k == "site_ids" else v for k, v in changes.items()
    }  # JSON for the audit
    if "site_ids" in before:
        before["site_ids"] = [str(x) for x in before["site_ids"] or []]
    for k, v in changes.items():
        setattr(u, k, v)
    if disabling or new_role:  # signed out everywhere, now
        db.execute(delete(UserSession).where(UserSession.user_id == u.id))
    if changes:
        audit(
            db,
            "updated",
            "users",
            row_id=u.id,
            user_id=actor.id,
            diff={"before": before, "after": shown, "username": u.username},
        )
    db.commit()
    db.refresh(u)
    return to_out(db, u)


def unlock(db: Session, user_id: uuid.UUID, actor: User) -> UserAdminOut:
    u = _get(db, user_id)
    u.failed_logins, u.locked_until = 0, None
    audit(db, "unlocked", "users", row_id=u.id, user_id=actor.id, diff={"username": u.username})
    db.commit()
    db.refresh(u)
    return to_out(db, u)


def reset_password(db: Session, user_id: uuid.UUID, actor: User) -> str:
    u = _get(db, user_id)
    if u.auth_source != "local":
        raise ApiError(422, "NOT_LOCAL", "บัญชีนี้ใช้รหัสผ่านจาก Active Directory รีเซ็ตที่นี่ไม่ได้")
    temp = _temp_password()
    u.password_hash = hash_password(temp)
    u.must_change_password = True
    u.failed_logins, u.locked_until = 0, None
    db.execute(delete(UserSession).where(UserSession.user_id == u.id))
    audit(
        db,
        "password_reset",
        "users",
        row_id=u.id,
        user_id=actor.id,
        diff={"username": u.username, "via": "web"},
    )
    db.commit()
    return temp


def reset_mfa(db: Session, user_id: uuid.UUID, actor: User) -> UserAdminOut:
    """Admin clears someone's 2FA (lost phone); they set it up again at their next sign-in."""
    u = _get(db, user_id)
    mfa.reset(db, u, actor_id=actor.id, via="web")
    db.commit()
    db.refresh(u)
    return to_out(db, u)
