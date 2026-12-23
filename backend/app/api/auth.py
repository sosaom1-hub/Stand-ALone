import ipaddress
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated

import httpx
from fastapi import APIRouter, Cookie, Depends, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth import oidc, site_scope, va
from app.auth.deps import current_session, session_user
from app.auth.passwords import (
    DUMMY_HASH,
    hash_password,
    needs_rehash,
    password_problem,
    verify_password,
)
from app.auth.permissions import perms_for
from app.auth.sessions import ABSOLUTE_TIMEOUT, COOKIE_NAME, create_session, revoke, revoke_others
from app.config import get_settings
from app.db import get_db
from app.errors import ApiError
from app.models import AuditLog, User, UserSession
from app.schemas.auth import (
    ChangePasswordIn,
    LoginIn,
    MfaBackupCodesOut,
    MfaChallengeIn,
    MfaCodeIn,
    MfaConfirmOut,
    MfaProofIn,
    MfaSetupOut,
    MfaStatusOut,
    MfaStep,
    SessionOut,
    UserOut,
)
from app.services import mfa

router = APIRouter(prefix="/auth", tags=["auth"])

MAX_FAILURES = 5
LOCK_FOR = timedelta(minutes=15)
AUTH_FAILED = ApiError(401, "AUTH_FAILED", "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง หรือบัญชีถูกล็อกชั่วคราว")

DB = Annotated[Session, Depends(get_db)]


def _ip(request: Request) -> str | None:
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host)) if host else None
    except ValueError:  # e.g. unix socket or test client — not an IP
        return None


# on top of the per-account lock, an address that keeps failing (any accounts) waits
IP_FAILS, IP_WINDOW = 20, timedelta(minutes=10)


PASSWORD_BUCKET, SSO_BUCKET = ("login_failed", "mfa_failed"), ("sso_failed",)


def throttle(db: Session, ip: str | None, now: datetime, bucket: tuple[str, ...] = PASSWORD_BUCKET) -> None:
    """429 when this address failed IP_FAILS times in IP_WINDOW. Counted from the audit trail, which
    records every failed password and 2FA code with its address already. SSO failures count apart."""
    if ip is None:
        return
    fails = db.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(
            AuditLog.ip == ip,
            AuditLog.action.in_(bucket),
            AuditLog.at > now - IP_WINDOW,
        )
    )
    if (fails or 0) >= IP_FAILS:
        raise ApiError(429, "TOO_MANY_ATTEMPTS", "เข้าสู่ระบบผิดหลายครั้งจากเครื่องนี้ รอ 10 นาทีแล้วลองใหม่")


@router.post("/login", response_model=SessionOut | MfaStep)
def login(
    body: LoginIn,
    request: Request,
    response: Response,
    db: DB,
    trust: Annotated[str | None, Cookie(alias=mfa.TRUST_COOKIE)] = None,
) -> SessionOut | MfaStep:
    username = body.username.strip().lower()
    ip = _ip(request)
    throttle(db, ip, datetime.now(UTC))
    now = datetime.now(UTC)
    user = db.scalar(select(User).where(User.username == username))

    usable = user is not None and user.is_active and user.password_hash and user.auth_source == "local"
    locked = user is not None and user.locked_until is not None and user.locked_until > now
    gone = user is not None and va.expired(user, now)
    walled = user is not None and not va.ip_allowed(user, ip)
    if user is None or not usable or locked or gone or walled or user.password_hash is None:
        verify_password(DUMMY_HASH, body.password)  # equalise timing
        reason = "locked" if locked else "expired" if gone else "va_ip" if walled else "unknown_or_inactive"
        audit(
            db,
            "login_failed",
            "users",
            row_id=user.id if user else None,
            diff={"username": username, "reason": reason},
            ip=ip,
        )
        db.commit()
        raise AUTH_FAILED

    if not verify_password(user.password_hash, body.password):
        user.failed_logins += 1
        reason = "bad_password"
        if user.failed_logins >= MAX_FAILURES:
            user.locked_until = now + LOCK_FOR
            user.failed_logins = 0
            reason = "locked_now"
        audit(
            db, "login_failed", "users", row_id=user.id, diff={"username": username, "reason": reason}, ip=ip
        )
        db.commit()
        raise AUTH_FAILED

    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
    # the second step: a challenge, no session yet
    if mfa.enabled(user) and not mfa.trusted(db, user, trust, now):
        return _challenge(db, user, "login", ip, now)
    if not mfa.enabled(user) and get_settings().mfa_required:
        return _challenge(db, user, "setup", ip, now)
    return _sign_in(db, user, request, response, now)


def _challenge(db: Session, user: User, purpose: str, ip: str | None, now: datetime) -> MfaStep:
    token = mfa.start(db, user, purpose, ip, now)
    audit(db, "login_password_ok", "users", row_id=user.id, diff={"next": purpose}, ip=ip)
    db.commit()
    status = "mfa_required" if purpose == "login" else "mfa_setup_required"
    return MfaStep(status=status, challenge=token, expires_in=int(mfa.CHALLENGE_TTL.total_seconds()))


def _sign_in(
    db: Session, user: User, request: Request, response: Response, now: datetime, method: str = "password"
) -> SessionOut:
    """Both steps passed (or only one is needed): the session, its cookie."""
    ip = _ip(request)
    user.failed_logins = 0
    user.locked_until = None
    user.last_login_at = now
    token, s = create_session(db, user, ip, request.headers.get("user-agent"))
    audit(db, "login", "users", row_id=user.id, user_id=user.id, diff={"method": method}, ip=ip)
    db.commit()
    db.refresh(user)

    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=int(ABSOLUTE_TIMEOUT.total_seconds()),
        httponly=True,
        secure=get_settings().cookie_secure,
        samesite="strict",
        path="/",
    )
    return SessionOut(
        user=UserOut.model_validate(user),
        csrf_token=s.csrf_token,
        permissions=perms_for(user.role),
        site_ids=sorted(site_scope.sites_of(user) or []),
    )


def _user_of(db: Session, ch: object) -> User:
    user = db.get(User, getattr(ch, "user_id", None))
    now = datetime.now(UTC)
    if user is None or not user.is_active or (user.locked_until is not None and user.locked_until > now):
        raise mfa.failed()
    return user


def _remember(db: Session, user: User, request: Request, response: Response, now: datetime) -> None:
    token = mfa.remember(db, user, _ip(request), request.headers.get("user-agent"), now)
    response.set_cookie(
        mfa.TRUST_COOKIE,
        token,
        max_age=int(mfa.TRUST_FOR.total_seconds()),
        httponly=True,
        secure=get_settings().cookie_secure,
        samesite="strict",
        path="/api/v1/auth",
    )


@router.get("/sso")
def sso() -> dict[str, bool]:
    """The login page shows "เข้าระบบด้วยบัญชีบริษัท" only when this is on."""
    return {"enabled": oidc.enabled()}


SSO_OFF = ApiError(404, "SSO_OFF", "ยังไม่ได้เปิดการเข้าระบบด้วยบัญชีบริษัท")


@router.get("/oidc/start")
def oidc_start() -> RedirectResponse:
    if not oidc.enabled():
        raise SSO_OFF
    url, kept = oidc.start()
    r = RedirectResponse(url, 302)
    # lax, not strict: Microsoft sends the browser back here from its own site
    r.set_cookie(
        oidc.COOKIE,
        kept,
        max_age=oidc.TTL,
        httponly=True,
        secure=get_settings().cookie_secure,
        samesite="lax",
        path=oidc.COOKIE_PATH,
    )
    return r


@router.get("/oidc/callback")
def oidc_callback(
    request: Request,
    db: DB,
    code: str = "",
    state: str = "",
    error: str = "",
    kept: Annotated[str | None, Cookie(alias=oidc.COOKIE)] = None,
) -> RedirectResponse:
    """Back from Microsoft: an active company account (auth_source 'ad') is signed in; nothing else is."""
    if not oidc.enabled():
        raise SSO_OFF
    ip, now = _ip(request), datetime.now(UTC)
    throttle(db, ip, now, SSO_BUCKET)

    def denied(reason: str, user: User | None = None, who: str = "") -> RedirectResponse:  # oidc.REASONS only
        audit(
            db,
            "sso_failed",
            "users",
            row_id=user.id if user else None,
            diff={"username": who[:254], "reason": reason, "method": "oidc"},
            ip=ip,
        )
        db.commit()
        r = RedirectResponse("/?sso=denied", 302)
        r.delete_cookie(oidc.COOKIE, path=oidc.COOKIE_PATH)
        return r

    try:
        st, nonce, verifier = (kept or "").split(".")
    except ValueError:
        return denied("no_state")
    if error:
        return denied("idp_error")
    if not code or not st or not secrets.compare_digest(st, state):  # "" == "" must not pass
        return denied("state")
    try:
        c = oidc.claims(oidc.exchange(code, verifier)["id_token"], nonce)
    except ValueError as e:
        return denied(str(e) if str(e) in oidc.REASONS else "token")
    except (KeyError, IndexError, httpx.HTTPError):
        return denied("token")
    oid, tid, upn = str(c["oid"]), str(c["tid"]), oidc.upn(c)
    user = db.scalar(select(User).where(User.oidc_oid == oid, User.oidc_tid == tid))
    if user is None:  # first sign-in: bind on username == the full UPN only, never email or a name part
        unbound = select(User).where(User.oidc_oid.is_(None), User.auth_source == "ad", User.is_active)
        found = db.scalar(unbound.where(User.username == upn)) if upn else None  # username is unique
        if found is None:  # nobody is created here: an admin adds the user and the role first
            return denied("no_user", who=upn)
        user = found
        user.oidc_oid, user.oidc_tid = oid, tid
    locked = user.locked_until is not None and user.locked_until > now
    if not user.is_active or user.auth_source != "ad" or locked:
        db.rollback()  # no binding for an account that may not sign in
        return denied("not_allowed", user, user.username)
    r = RedirectResponse("/", 302)
    r.delete_cookie(oidc.COOKIE, path=oidc.COOKIE_PATH)
    _sign_in(db, user, request, r, now, method="oidc")  # Microsoft's MFA stood for ours
    return r


@router.post("/login/mfa", response_model=SessionOut)
def login_mfa(body: MfaCodeIn, request: Request, response: Response, db: DB) -> SessionOut:
    """The second step: a code from the app, or one backup code."""
    now = datetime.now(UTC)
    ip = _ip(request)
    throttle(db, ip, now)
    ch = mfa.take(db, body.challenge, ip, ("login",), now)
    user = _user_of(db, ch)
    if body.code:
        ok = mfa.check_code(user, mfa.secret_of(user), body.code, now)
    elif body.backup_code:
        ok = mfa.use_backup_code(db, user, body.backup_code, ip, now)
    else:
        ok = False
    if not ok:
        raise mfa.wrong(db, ch, user, ip, now)
    db.delete(ch)
    if body.remember_device:
        _remember(db, user, request, response, now)
    return _sign_in(db, user, request, response, now)


@router.post("/mfa/setup", response_model=MfaSetupOut)
def mfa_setup(body: MfaChallengeIn, request: Request, db: DB) -> MfaSetupOut:
    """First set-up, right after the password: a QR to scan. Nothing switches on until a code confirms it."""
    now = datetime.now(UTC)
    ch = mfa.take(db, body.challenge, _ip(request), ("setup",), now)
    user = _user_of(db, ch)
    e = mfa.begin_setup(ch, user)
    db.commit()
    return MfaSetupOut(secret_b32=e.secret_b32, otpauth_uri=e.otpauth_uri, qr_svg=e.qr_svg)


@router.post("/mfa/setup/confirm", response_model=MfaConfirmOut)
def mfa_setup_confirm(body: MfaCodeIn, request: Request, response: Response, db: DB) -> MfaConfirmOut:
    now = datetime.now(UTC)
    ip = _ip(request)
    ch = mfa.take(db, body.challenge, ip, ("setup",), now)
    user = _user_of(db, ch)
    codes = mfa.finish_setup(db, ch, user, body.code or "", ip, now)
    db.delete(ch)
    if body.remember_device:
        _remember(db, user, request, response, now)
    return MfaConfirmOut(backup_codes=codes, session=_sign_in(db, user, request, response, now))


@router.post("/logout", status_code=204)
def logout(
    request: Request, response: Response, db: DB, s: Annotated[UserSession, Depends(current_session)]
) -> None:
    audit(db, "logout", "users", row_id=s.user_id, user_id=s.user_id, ip=_ip(request))
    revoke(db, s)
    db.commit()
    response.delete_cookie(COOKIE_NAME, path="/")


@router.get("/me", response_model=SessionOut)
def me(
    s: Annotated[UserSession, Depends(current_session)], user: Annotated[User, Depends(session_user)]
) -> SessionOut:
    return SessionOut(
        user=UserOut.model_validate(user),
        csrf_token=s.csrf_token,
        permissions=perms_for(user.role),
        site_ids=sorted(site_scope.sites_of(user) or []),
    )


@router.post("/change-password", status_code=204)
def change_password(
    body: ChangePasswordIn,
    request: Request,
    db: DB,
    s: Annotated[UserSession, Depends(current_session)],
    user: Annotated[User, Depends(session_user)],
) -> None:
    if not user.password_hash or not verify_password(user.password_hash, body.current_password):
        raise ApiError(401, "AUTH_FAILED", "รหัสผ่านปัจจุบันไม่ถูกต้อง")
    problem = password_problem(body.new_password, user.username)
    if problem:
        raise ApiError(422, "WEAK_PASSWORD", problem)
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    revoke_others(db, user.id, keep_id=s.id)
    mfa.forget_devices(db, user)  # a new password forgets remembered browsers
    audit(db, "password_changed", "users", row_id=user.id, user_id=user.id, ip=_ip(request))
    db.commit()


# ---- one's own 2FA, signed in ---------------------------------------------------------

Me = Annotated[User, Depends(session_user)]
Sess = Annotated[UserSession, Depends(current_session)]


@router.get("/mfa", response_model=MfaStatusOut)
def mfa_status(_: Sess, user: Me, db: DB) -> MfaStatusOut:
    st = mfa.status(db, user, datetime.now(UTC))
    return MfaStatusOut(
        enabled_at=st.enabled_at, backup_codes_left=st.backup_codes_left, trusted_devices=st.trusted_devices
    )


@router.post("/mfa/backup-codes", response_model=MfaBackupCodesOut)
def mfa_backup_codes(body: MfaProofIn, request: Request, _: Sess, user: Me, db: DB) -> MfaBackupCodesOut:
    """Ten new backup codes (a code from the app first); the old set stops working."""
    return MfaBackupCodesOut(
        backup_codes=mfa.regenerate(db, user, body.code or "", _ip(request), datetime.now(UTC))
    )


@router.post("/mfa/reenroll", response_model=MfaSetupOut)
def mfa_reenroll(body: MfaProofIn, request: Request, _: Sess, user: Me, db: DB) -> MfaSetupOut:
    """A new phone, or 2FA switched on by choice: a QR for a new secret.
    Nothing changes until it is confirmed."""
    e = mfa.begin_reenroll(db, user, body.code, body.backup_code, _ip(request), datetime.now(UTC))
    return MfaSetupOut(secret_b32=e.secret_b32, otpauth_uri=e.otpauth_uri, qr_svg=e.qr_svg)


@router.post("/mfa/reenroll/confirm", response_model=MfaBackupCodesOut)
def mfa_reenroll_confirm(body: MfaProofIn, request: Request, _: Sess, user: Me, db: DB) -> MfaBackupCodesOut:
    codes = mfa.finish_reenroll(db, user, body.code or "", _ip(request), datetime.now(UTC))
    return MfaBackupCodesOut(backup_codes=codes)


@router.delete("/mfa/trusted-devices", status_code=204)
def mfa_forget_devices(request: Request, _: Sess, user: Me, db: DB) -> None:
    mfa.forget_all(db, user, _ip(request))
