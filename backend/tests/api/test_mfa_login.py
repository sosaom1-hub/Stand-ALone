"""SPEC §19.4: sign-in in two steps (M.2). The password alone never makes a session with 2FA on."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import crypto
from app.auth import totp
from app.config import get_settings
from app.errors import ApiError
from app.models import AuditLog, MfaBackupCode, MfaChallenge, TrustedDevice, User, UserSession
from app.services import mfa
from tests.factories import PASSWORD, make_user

LOGIN = "/api/v1/auth/login"


def enrolled(db: Session, username: str = "somchai") -> tuple[User, str]:
    """An account that has set up 2FA already, with its secret."""
    u = make_user(db, username=username)
    secret = totp.new_secret()
    u.mfa_secret_enc = crypto.encrypt(secret, mfa.LABEL)
    u.mfa_enabled_at = datetime.now(UTC)
    db.commit()
    return u, secret


def now_code(secret: str, shift: int = 0) -> str:
    return totp.code_at(secret, totp.step_of(datetime.now(UTC)) + shift)


def password_step(client: TestClient, username: str = "somchai") -> dict[str, Any]:
    r = client.post(LOGIN, json={"username": username, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return dict(r.json())


@pytest.fixture
def required(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "mfa_required", True)


def test_without_2fa_and_not_required_the_password_is_enough(client: TestClient, db: Session) -> None:
    make_user(db)
    body = password_step(client)
    assert "csrf_token" in body and body.get("status", "ok") == "ok"


def test_an_account_with_2fa_gets_a_challenge_not_a_session(client: TestClient, db: Session) -> None:
    enrolled(db)
    body = password_step(client)
    assert body["status"] == "mfa_required" and len(body["challenge"]) >= 40
    assert "csrf_token" not in body
    assert client.get("/api/v1/auth/me").status_code == 401  # no half-way session
    assert db.scalar(select(func.count()).select_from(UserSession)) == 0
    # the token itself is not stored, only its sha256
    assert db.scalar(select(MfaChallenge.id)) != body["challenge"]


def test_the_right_code_signs_in_once(client: TestClient, db: Session) -> None:
    _, secret = enrolled(db)
    ch = password_step(client)["challenge"]
    r = client.post(f"{LOGIN}/mfa", json={"challenge": ch, "code": now_code(secret)})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["username"] == "somchai"
    assert client.get("/api/v1/auth/me").status_code == 200
    again = client.post(f"{LOGIN}/mfa", json={"challenge": ch, "code": now_code(secret)})
    assert again.status_code == 401 and again.json()["error"]["code"] == "MFA_FAILED"  # used once


def test_the_same_code_cannot_sign_in_twice(client: TestClient, db: Session) -> None:
    _, secret = enrolled(db)
    code = now_code(secret)
    assert (
        client.post(
            f"{LOGIN}/mfa", json={"challenge": password_step(client)["challenge"], "code": code}
        ).status_code
        == 200
    )
    client.cookies.clear()
    r = client.post(f"{LOGIN}/mfa", json={"challenge": password_step(client)["challenge"], "code": code})
    assert r.status_code == 401  # replay


def test_five_wrong_codes_lock_the_account(client: TestClient, db: Session) -> None:
    u, secret = enrolled(db)
    ch = password_step(client)["challenge"]
    for _ in range(5):
        r = client.post(f"{LOGIN}/mfa", json={"challenge": ch, "code": "000000"})
        assert r.status_code == 401 and r.json()["error"]["message"] == "รหัสยืนยันไม่ถูกต้องหรือหมดเวลา"
    db.refresh(u)
    assert u.locked_until is not None and u.locked_until > datetime.now(UTC)
    # locked: even the password step fails now
    assert client.post(LOGIN, json={"username": "somchai", "password": PASSWORD}).status_code == 401
    assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "mfa_failed")) == 5


def test_an_expired_or_foreign_challenge_fails(client: TestClient, db: Session) -> None:
    _, secret = enrolled(db)
    ch = password_step(client)["challenge"]
    db.execute(MfaChallenge.__table__.update().values(expires_at=datetime.now(UTC) - timedelta(seconds=1)))
    db.commit()
    assert client.post(f"{LOGIN}/mfa", json={"challenge": ch, "code": now_code(secret)}).status_code == 401
    ch = password_step(client)["challenge"]
    db.execute(MfaChallenge.__table__.update().values(ip="10.9.9.9"))  # signed in from somewhere else
    db.commit()
    assert client.post(f"{LOGIN}/mfa", json={"challenge": ch, "code": now_code(secret)}).status_code == 401


def test_a_backup_code_works_once(client: TestClient, db: Session) -> None:
    u, _ = enrolled(db)
    codes = mfa.new_backup_codes(db, u)
    db.commit()
    assert len(codes) == 10 and all(len(c) == 9 and c[4] == "-" for c in codes)
    stored = db.scalars(select(MfaBackupCode.code_hash)).all()
    assert codes[0] not in stored and all(h.startswith("$argon2") for h in stored)
    r = client.post(
        f"{LOGIN}/mfa", json={"challenge": password_step(client)["challenge"], "backup_code": codes[0]}
    )
    assert r.status_code == 200, r.text
    client.cookies.clear()
    r = client.post(
        f"{LOGIN}/mfa", json={"challenge": password_step(client)["challenge"], "backup_code": codes[0]}
    )
    assert r.status_code == 401
    assert (
        db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "mfa_backup_used")) == 1
    )


def test_remember_this_browser_for_30_days(client: TestClient, db: Session) -> None:
    _, secret = enrolled(db)
    r = client.post(
        f"{LOGIN}/mfa",
        json={
            "challenge": password_step(client)["challenge"],
            "code": now_code(secret),
            "remember_device": True,
        },
    )
    trust = r.cookies.get(mfa.TRUST_COOKIE)
    assert trust and db.scalar(select(TrustedDevice.id)) != trust  # only its sha256 is kept
    exp = db.scalar(select(TrustedDevice.expires_at))
    assert exp is not None and timedelta(days=29) < exp - datetime.now(UTC) <= timedelta(days=30)
    client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": r.json()["csrf_token"]})
    client.cookies.set(mfa.TRUST_COOKIE, trust)
    body = password_step(client)
    assert "csrf_token" in body  # this browser skips the second step


def test_a_remembered_browser_is_one_users_only(client: TestClient, db: Session) -> None:
    _, secret = enrolled(db)
    enrolled(db, "somsri")
    r = client.post(
        f"{LOGIN}/mfa",
        json={
            "challenge": password_step(client)["challenge"],
            "code": now_code(secret),
            "remember_device": True,
        },
    )
    trust = r.cookies.get(mfa.TRUST_COOKIE) or ""
    client.cookies.clear()
    client.cookies.set(mfa.TRUST_COOKIE, trust)
    assert password_step(client, "somsri")["status"] == "mfa_required"


def test_changing_the_password_forgets_remembered_browsers(client: TestClient, db: Session) -> None:
    _, secret = enrolled(db)
    r = client.post(
        f"{LOGIN}/mfa",
        json={
            "challenge": password_step(client)["challenge"],
            "code": now_code(secret),
            "remember_device": True,
        },
    )
    h = {"X-CSRF-Token": r.json()["csrf_token"]}
    c = client.post(
        "/api/v1/auth/change-password",
        headers=h,
        json={"current_password": PASSWORD, "new_password": "Another-Strong-Pass-42"},
    )
    assert c.status_code == 204, c.text
    assert db.scalar(select(func.count()).select_from(TrustedDevice)) == 0


def test_required_first_setup_shows_a_qr_then_gives_backup_codes(
    client: TestClient, db: Session, required: None
) -> None:
    u = make_user(db)
    body = password_step(client)
    assert body["status"] == "mfa_setup_required"
    ch = body["challenge"]
    s = client.post("/api/v1/auth/mfa/setup", json={"challenge": ch})
    assert s.status_code == 200, s.text
    secret = s.json()["secret_b32"]
    assert s.json()["otpauth_uri"].startswith("otpauth://totp/Stand-ALone%20IT%20Ops:somchai?")
    assert s.json()["qr_svg"].startswith("<svg")
    db.refresh(u)
    assert u.mfa_enabled_at is None  # not until a code proves the phone has it
    bad = client.post("/api/v1/auth/mfa/setup/confirm", json={"challenge": ch, "code": "000000"})
    assert bad.status_code == 401
    ok = client.post("/api/v1/auth/mfa/setup/confirm", json={"challenge": ch, "code": now_code(secret)})
    assert ok.status_code == 200, ok.text
    assert len(ok.json()["backup_codes"]) == 10 and ok.json()["session"]["user"]["username"] == "somchai"
    assert client.get("/api/v1/auth/me").status_code == 200
    db.refresh(u)
    assert u.mfa_enabled_at is not None and u.mfa_secret_enc and secret.encode() not in u.mfa_secret_enc
    assert crypto.decrypt(u.mfa_secret_enc, mfa.LABEL) == secret
    # the setup challenge is spent: no second QR for it
    assert client.post("/api/v1/auth/mfa/setup", json={"challenge": ch}).status_code == 401


def test_a_login_challenge_cannot_start_a_setup(client: TestClient, db: Session) -> None:
    enrolled(db)
    ch = password_step(client)["challenge"]
    assert client.post("/api/v1/auth/mfa/setup", json={"challenge": ch}).status_code == 401


def test_no_secret_or_code_in_the_audit_log(client: TestClient, db: Session, required: None) -> None:
    make_user(db)
    ch = password_step(client)["challenge"]
    secret = client.post("/api/v1/auth/mfa/setup", json={"challenge": ch}).json()["secret_b32"]
    codes = client.post(
        "/api/v1/auth/mfa/setup/confirm", json={"challenge": ch, "code": now_code(secret)}
    ).json()["backup_codes"]
    text = " ".join(str(a.diff) for a in db.scalars(select(AuditLog)))
    assert secret not in text and not any(c in text for c in codes) and ch not in text
    assert {"mfa_enrolled"} <= set(db.scalars(select(AuditLog.action)))


def test_a_challenge_from_a_real_ip_is_found_again(db: Session) -> None:
    """The column is INET: it comes back as an ipaddress object, the request gives a string (found by e2e)."""
    u, _ = enrolled(db)
    now = datetime.now(UTC)
    token = mfa.start(db, u, "login", "127.0.0.1", now)
    db.commit()
    db.expire_all()  # read back from the database, as the next request does
    assert mfa.take(db, token, "127.0.0.1", ("login",), now).user_id == u.id
    with pytest.raises(ApiError):
        mfa.take(db, token, "10.0.0.9", ("login",), now)
