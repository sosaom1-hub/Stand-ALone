"""2FA with an authenticator app: challenges between the two sign-in steps, codes, backup codes,
remembered browsers.

- A challenge is a random token whose sha256 is stored: 5 minutes, the IP that passed the password, 5 tries,
  used once. Each wrong code also counts towards the account lock, like a wrong password.
- The TOTP secret is stored encrypted (app/crypto.py, label `itops-mfa-v1`); backup codes argon2-hashed;
  a remembered browser by its cookie's sha256. Nothing readable sits in the database, the audit log or logs.
"""

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import crypto
from app.audit import audit
from app.auth import totp
from app.auth.passwords import hash_password, verify_password
from app.errors import ApiError
from app.models import MfaBackupCode, MfaChallenge, TrustedDevice, User, UserSession

LABEL = "itops-mfa-v1"
CHALLENGE_TTL = timedelta(minutes=5)
MAX_TRIES = 5
MAX_FAILURES = 5  # same lock as a wrong password (api/auth.py)
LOCK_FOR = timedelta(minutes=15)
TRUST_FOR = timedelta(days=30)
TRUST_COOKIE = "itops_mfa_trust"
BACKUP_COUNT = 10
BACKUP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o, 1/l/i


def failed() -> ApiError:
    return ApiError(401, "MFA_FAILED", "รหัสยืนยันไม่ถูกต้องหรือหมดเวลา")


def _sha(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def enabled(u: User) -> bool:
    return u.mfa_enabled_at is not None and u.mfa_secret_enc is not None


# ---- challenges --------------------------------------------------------------------------------


def start(db: Session, user: User, purpose: str, ip: str | None, now: datetime) -> str:
    """A new challenge for the second step. Older ones of this user end (one sign-in at a time)."""
    db.execute(delete(MfaChallenge).where(MfaChallenge.user_id == user.id))
    token = secrets.token_urlsafe(32)
    db.add(
        MfaChallenge(id=_sha(token), user_id=user.id, purpose=purpose, ip=ip, expires_at=now + CHALLENGE_TTL)
    )
    return token


def take(db: Session, token: str, ip: str | None, purposes: tuple[str, ...], now: datetime) -> MfaChallenge:
    ch = db.get(MfaChallenge, _sha(token)) if token else None
    if (
        ch is None
        or ch.purpose not in purposes
        or ch.expires_at <= now
        or ch.attempts >= MAX_TRIES
        or (str(ch.ip) if ch.ip else None) != (ip or None)  # INET reads back as an ipaddress object
    ):
        raise failed()
    return ch


def wrong(db: Session, ch: MfaChallenge, user: User, ip: str | None, now: datetime) -> ApiError:
    """A wrong code: counts on the challenge and on the account; commits. Returns the error to raise."""
    ch.attempts += 1
    user.failed_logins += 1
    reason = "bad_code"
    if user.failed_logins >= MAX_FAILURES:
        user.locked_until, user.failed_logins, reason = now + LOCK_FOR, 0, "locked_now"
        db.delete(ch)
    elif ch.attempts >= MAX_TRIES:
        db.delete(ch)
    audit(db, "mfa_failed", "users", row_id=user.id, diff={"reason": reason}, ip=ip)
    db.commit()
    return failed()


# ---- codes -------------------------------------------------------------------------------------


def secret_of(u: User) -> str:
    if u.mfa_secret_enc is None:
        raise failed()
    try:
        return crypto.decrypt(u.mfa_secret_enc, LABEL)
    except crypto.DecryptError:  # SECRET_KEY changed: only an Admin reset helps (RUNNING.md)
        raise failed() from None


def check_code(u: User, secret: str, code: str, now: datetime) -> bool:
    """True once per time step; the step is remembered so the same code never works twice."""
    step = totp.match(secret, code.strip(), now, last_step=u.mfa_last_step)
    if step is None:
        return False
    u.mfa_last_step = step
    return True


def _backup_code() -> str:
    pick = "".join(secrets.choice(BACKUP_ALPHABET) for _ in range(8))
    return f"{pick[:4]}-{pick[4:]}"


def new_backup_codes(db: Session, u: User) -> list[str]:
    """Ten new one-time codes; the old set stops working now. Shown once, stored hashed.
    The caller commits."""
    db.execute(delete(MfaBackupCode).where(MfaBackupCode.user_id == u.id))
    codes = [_backup_code() for _ in range(BACKUP_COUNT)]
    for c in codes:
        db.add(MfaBackupCode(id=uuid.uuid4(), user_id=u.id, code_hash=hash_password(c)))
    return codes


def use_backup_code(db: Session, u: User, code: str, ip: str | None, now: datetime) -> bool:
    plain = code.strip().lower()
    if len(plain) != 9:
        return False
    for row in db.scalars(
        select(MfaBackupCode).where(MfaBackupCode.user_id == u.id, MfaBackupCode.used_at.is_(None))
    ):
        if verify_password(row.code_hash, plain):
            row.used_at = now
            audit(db, "mfa_backup_used", "users", row_id=u.id, user_id=u.id, ip=ip)
            return True
    return False


# ---- set-up ------------------------------------------------------------------------------------


@dataclass
class Enrolment:
    secret_b32: str
    otpauth_uri: str
    qr_svg: str


def begin_setup(ch: MfaChallenge, u: User) -> Enrolment:
    """A fresh secret held on the challenge until a code proves the phone has it. The caller commits."""
    secret = totp.new_secret()
    ch.pending_secret_enc = crypto.encrypt(secret, LABEL)
    uri = totp.otpauth_uri(secret, u.username)
    return Enrolment(secret, uri, totp.qr_svg(uri))


def finish_setup(
    db: Session, ch: MfaChallenge, u: User, code: str, ip: str | None, now: datetime
) -> list[str]:
    """Check the code against the pending secret, switch 2FA on, give the backup codes.
    Raises on a wrong code."""
    if ch.pending_secret_enc is None:
        raise failed()
    secret = crypto.decrypt(ch.pending_secret_enc, LABEL)
    step = totp.match(secret, code.strip(), now, last_step=None)  # a new secret: nothing used with it yet
    if step is None:
        raise wrong(db, ch, u, ip, now)  # the current secret's last step stays as it was
    u.mfa_last_step = step
    u.mfa_secret_enc, u.mfa_enabled_at = ch.pending_secret_enc, now
    codes = new_backup_codes(db, u)
    forget_devices(db, u)  # a new phone: browsers remembered with the old one no longer count
    audit(db, "mfa_enrolled", "users", row_id=u.id, user_id=u.id, ip=ip)
    return codes


# ---- remembered browsers -------------------------------------------------------------------------


def remember(db: Session, u: User, ip: str | None, user_agent: str | None, now: datetime) -> str:
    token = secrets.token_urlsafe(32)
    db.add(
        TrustedDevice(
            id=_sha(token),
            user_id=u.id,
            expires_at=now + TRUST_FOR,
            last_used_at=now,
            user_agent=(user_agent or "")[:256] or None,
            ip=ip,
        )
    )
    audit(db, "mfa_trusted_device_added", "users", row_id=u.id, user_id=u.id, ip=ip)
    return token


def trusted(db: Session, u: User, cookie: str | None, now: datetime) -> bool:
    if not cookie:
        return False
    d = db.get(TrustedDevice, _sha(cookie))
    if d is None or d.user_id != u.id or d.expires_at <= now:
        return False
    d.last_used_at = now
    return True


def forget_devices(db: Session, u: User) -> int:
    res = db.execute(delete(TrustedDevice).where(TrustedDevice.user_id == u.id))
    return int(getattr(res, "rowcount", 0) or 0)


# ---- one's own 2FA, signed in, and resets ---------------------------------------------


@dataclass
class Status:
    enabled_at: datetime | None
    backup_codes_left: int
    trusted_devices: int


def status(db: Session, u: User, now: datetime) -> Status:
    left = db.scalar(
        select(func.count())
        .select_from(MfaBackupCode)
        .where(MfaBackupCode.user_id == u.id, MfaBackupCode.used_at.is_(None))
    )
    devices = db.scalar(
        select(func.count())
        .select_from(TrustedDevice)
        .where(TrustedDevice.user_id == u.id, TrustedDevice.expires_at > now)
    )
    return Status(u.mfa_enabled_at if enabled(u) else None, int(left or 0), int(devices or 0))


def prove(
    db: Session, u: User, code: str | None, backup_code: str | None, ip: str | None, now: datetime
) -> None:
    """A signed-in user shows they hold the phone (or a backup code) before changing their 2FA.
    Commits a failure."""
    ok = False
    if code:
        ok = check_code(u, secret_of(u), code, now)
    elif backup_code:
        ok = use_backup_code(db, u, backup_code, ip, now)
    if not ok:
        u.failed_logins += 1
        if u.failed_logins >= MAX_FAILURES:  # same lock as the sign-in
            u.locked_until, u.failed_logins = now + LOCK_FOR, 0
        audit(
            db, "mfa_failed", "users", row_id=u.id, user_id=u.id, diff={"reason": "bad_code_signed_in"}, ip=ip
        )
        db.commit()
        raise failed()


def regenerate(db: Session, u: User, code: str, ip: str | None, now: datetime) -> list[str]:
    if not enabled(u):
        raise ApiError(409, "MFA_OFF", "ยังไม่ได้ตั้งยืนยัน 2 ขั้น")
    prove(db, u, code, None, ip, now)
    codes = new_backup_codes(db, u)
    audit(db, "mfa_backup_regenerated", "users", row_id=u.id, user_id=u.id, ip=ip)
    db.commit()
    return codes


def begin_reenroll(
    db: Session, u: User, code: str | None, backup_code: str | None, ip: str | None, now: datetime
) -> Enrolment:
    """A new phone (or 2FA turned on by choice): proof first when 2FA is on;
    the old secret keeps working until the new one is confirmed."""
    if enabled(u):
        prove(db, u, code, backup_code, ip, now)
    token = start(db, u, "reenroll", ip, now)
    db.flush()
    ch = db.get(MfaChallenge, _sha(token))
    if ch is None:
        raise failed()
    e = begin_setup(ch, u)
    db.commit()
    return e


def finish_reenroll(db: Session, u: User, code: str, ip: str | None, now: datetime) -> list[str]:
    ch = db.scalars(
        select(MfaChallenge).where(MfaChallenge.user_id == u.id, MfaChallenge.purpose == "reenroll")
    ).first()
    if ch is None or ch.expires_at <= now or ch.attempts >= MAX_TRIES:
        raise failed()
    codes = finish_setup(db, ch, u, code, ip, now)
    db.delete(ch)
    db.commit()
    return codes


def forget_all(db: Session, u: User, ip: str | None) -> None:
    n = forget_devices(db, u)
    audit(db, "mfa_devices_forgotten", "users", row_id=u.id, user_id=u.id, diff={"devices": n}, ip=ip)
    db.commit()


def reset(db: Session, u: User, *, actor_id: uuid.UUID | None, via: str) -> None:
    """Admin (or the server console) clears someone's 2FA: secret, backup codes, remembered browsers, pending
    challenges and every session. They set it up again at their next sign-in (when required).
    The caller commits."""
    u.mfa_secret_enc = u.mfa_enabled_at = u.mfa_last_step = None
    u.failed_logins, u.locked_until = 0, None
    for table in (MfaBackupCode, TrustedDevice, MfaChallenge):
        db.execute(delete(table).where(table.user_id == u.id))
    db.execute(delete(UserSession).where(UserSession.user_id == u.id))
    audit(db, "mfa_reset", "users", row_id=u.id, user_id=actor_id, diff={"username": u.username, "via": via})
