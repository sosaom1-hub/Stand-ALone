import hmac
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth import va
from app.auth.permissions import PERMISSIONS, has_perm
from app.auth.sessions import COOKIE_NAME, load_session
from app.db import get_db
from app.errors import ApiError
from app.models import User, UserSession
from app.revisions import ACTOR, REQUEST

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CSRF_HEADER = "X-CSRF-Token"

NOT_AUTH = ApiError(401, "NOT_AUTHENTICATED", "กรุณาเข้าสู่ระบบ")


def current_session(request: Request, db: Annotated[Session, Depends(get_db)]) -> UserSession:
    token = request.cookies.get(COOKIE_NAME)
    s = load_session(db, token) if token else None
    if s is None:
        raise NOT_AUTH
    user = db.get(User, s.user_id)
    if user is None or not user.is_active or va.expired(user, datetime.now(UTC)):
        if user is not None and user.is_active:  # an account that ran out (§53.5): say so in the audit trail
            audit(db, "session_expired", "users", row_id=user.id, user_id=user.id)
        db.delete(s)
        db.commit()
        raise NOT_AUTH
    if request.method not in SAFE_METHODS:
        sent = request.headers.get(CSRF_HEADER, "")
        if not hmac.compare_digest(sent.encode(), s.csrf_token.encode()):
            raise ApiError(403, "CSRF_FAILED", "คำขอไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่")
    request.state.user = user
    # who and which request, for the revisions this request writes (app/revisions.py)
    db.info[ACTOR] = user.id
    db.info[REQUEST] = request.headers.get("X-Request-ID", "")[:64] or uuid.uuid4().hex
    return s


def session_user(request: Request, _: Annotated[UserSession, Depends(current_session)]) -> User:
    """Logged-in user, even if they still have to change their password."""
    user: User = request.state.user
    return user


def current_user(user: Annotated[User, Depends(session_user)]) -> User:
    if user.must_change_password:
        raise ApiError(403, "PASSWORD_CHANGE_REQUIRED", "กรุณาเปลี่ยนรหัสผ่านก่อนใช้งาน")
    return user


def require_perm(perm: str) -> Callable[[User], User]:
    """Dependency: the logged-in user must hold `perm`. Endpoints never check role names."""
    if perm not in PERMISSIONS:
        raise KeyError(perm)  # a typo must fail at import time, not deny at runtime

    def dep(user: Annotated[User, Depends(current_user)]) -> User:
        if not has_perm(user.role, perm):
            raise ApiError(403, "FORBIDDEN", "คุณไม่มีสิทธิ์ทำรายการนี้")
        return user

    dep.perm = perm  # type: ignore[attr-defined]  # read by the permission-matrix test
    return dep
