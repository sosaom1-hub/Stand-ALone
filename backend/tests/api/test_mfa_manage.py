"""SPEC §19.3–19.4: one's own 2FA signed in, Admin's reset, the console reset (M.4a)."""

from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

import app.seed.__main__ as cli
from app import crypto
from app.models import AuditLog, MfaBackupCode, TrustedDevice, User, UserSession
from app.services import mfa
from tests.api.test_mfa_login import LOGIN, enrolled, now_code, password_step
from tests.factories import make_user

MFA = "/api/v1/auth/mfa"


def signed_in_with_2fa(
    client: TestClient, db: Session, username: str = "somchai"
) -> tuple[User, str, dict[str, str]]:
    u, secret = enrolled(db, username)
    r = client.post(
        f"{LOGIN}/mfa",
        json={
            "challenge": password_step(client, username)["challenge"],
            "code": now_code(secret),
            "remember_device": True,
        },
    )
    assert r.status_code == 200, r.text
    return u, secret, {"X-CSRF-Token": r.json()["csrf_token"]}


def test_my_2fa_status(client: TestClient, db: Session) -> None:
    u, _, h = signed_in_with_2fa(client, db)
    mfa.new_backup_codes(db, u)
    db.commit()
    body = client.get(MFA, headers=h).json()
    assert body["enabled_at"] is not None and body["backup_codes_left"] == 10 and body["trusted_devices"] == 1


def test_new_backup_codes_need_a_code_and_end_the_old_set(client: TestClient, db: Session) -> None:
    u, secret, h = signed_in_with_2fa(client, db)
    old = mfa.new_backup_codes(db, u)
    db.commit()
    assert client.post(f"{MFA}/backup-codes", headers=h, json={"code": "000000"}).status_code == 401
    r = client.post(f"{MFA}/backup-codes", headers=h, json={"code": now_code(secret, 1)})
    assert r.status_code == 200, r.text
    new = r.json()["backup_codes"]
    assert len(new) == 10 and not set(new) & set(old)
    assert db.scalar(select(func.count()).select_from(MfaBackupCode)) == 10  # the old ten are gone
    assert "mfa_backup_regenerated" in set(db.scalars(select(AuditLog.action)))


def test_a_new_phone_with_the_current_code(client: TestClient, db: Session) -> None:
    u, secret, h = signed_in_with_2fa(client, db)
    r = client.post(f"{MFA}/reenroll", headers=h, json={"code": now_code(secret, 1)})
    assert r.status_code == 200, r.text
    fresh = r.json()["secret_b32"]
    assert fresh != secret and r.json()["qr_svg"].startswith("<svg")
    db.refresh(u)
    assert crypto.decrypt(u.mfa_secret_enc or b"", mfa.LABEL) == secret  # the old phone works until confirmed
    c = client.post(f"{MFA}/reenroll/confirm", headers=h, json={"code": now_code(fresh)})
    assert c.status_code == 200, c.text
    assert len(c.json()["backup_codes"]) == 10
    db.refresh(u)
    assert crypto.decrypt(u.mfa_secret_enc or b"", mfa.LABEL) == fresh
    assert db.scalar(select(func.count()).select_from(TrustedDevice)) == 0  # remembered with the old phone


def test_a_new_phone_needs_proof_when_2fa_is_on(client: TestClient, db: Session) -> None:
    _, _, h = signed_in_with_2fa(client, db)
    assert client.post(f"{MFA}/reenroll", headers=h, json={}).status_code == 401
    assert client.post(f"{MFA}/reenroll", headers=h, json={"code": "000000"}).status_code == 401


def test_turn_2fa_on_from_the_menu_while_it_is_not_required(client: TestClient, db: Session) -> None:
    make_user(db)
    s = password_step(client)
    h = {"X-CSRF-Token": s["csrf_token"]}
    r = client.post(f"{MFA}/reenroll", headers=h, json={})  # nothing to prove yet
    assert r.status_code == 200, r.text
    c = client.post(f"{MFA}/reenroll/confirm", headers=h, json={"code": now_code(r.json()["secret_b32"])})
    assert c.status_code == 200, c.text
    assert client.get(MFA, headers=h).json()["enabled_at"] is not None
    client.cookies.clear()
    assert password_step(client)["status"] == "mfa_required"  # from now on


def test_forget_every_remembered_browser(client: TestClient, db: Session) -> None:
    _, _, h = signed_in_with_2fa(client, db)
    assert client.delete(f"{MFA}/trusted-devices", headers=h).status_code == 204
    assert db.scalar(select(func.count()).select_from(TrustedDevice)) == 0
    assert "mfa_devices_forgotten" in set(db.scalars(select(AuditLog.action)))


def admin_headers(client: TestClient, db: Session, role: str = "admin") -> dict[str, str]:
    make_user(db, username="boss", role=role)
    body: dict[str, Any] = password_step(client, "boss")
    return {"X-CSRF-Token": body["csrf_token"]}


def test_admin_resets_someones_2fa(client: TestClient, db: Session) -> None:
    u, _, _ = signed_in_with_2fa(client, db)
    mfa.new_backup_codes(db, u)
    db.commit()
    client.cookies.clear()
    h = admin_headers(client, db)
    listed = {x["username"]: x for x in client.get("/api/v1/users", headers=h).json()}
    assert (listed["somchai"]["mfa_enabled"], listed["somchai"]["backup_codes_left"]) == (True, 10)
    assert listed["boss"]["mfa_enabled"] is False
    r = client.post(f"/api/v1/users/{u.id}/reset-mfa", headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["mfa_enabled"] is False
    db.refresh(u)
    assert (u.mfa_secret_enc, u.mfa_enabled_at, u.mfa_last_step) == (None, None, None)
    for table in (MfaBackupCode, TrustedDevice):
        assert db.scalar(select(func.count()).select_from(table)) == 0
    assert db.scalar(select(func.count()).select_from(UserSession).where(UserSession.user_id == u.id)) == 0
    a = db.scalars(select(AuditLog).where(AuditLog.action == "mfa_reset")).one()
    assert a.row_id == str(u.id) and a.user_id is not None and a.user_id != u.id  # who did it, to whom


def test_it_system_cannot_reset_2fa(client: TestClient, db: Session) -> None:
    u = make_user(db)
    h = admin_headers(client, db, role="it_system")
    assert client.post(f"/api/v1/users/{u.id}/reset-mfa", headers=h).status_code == 403


def test_the_console_resets_admins_own_2fa(
    db: Session, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(cli, "get_engine", lambda: engine)  # the test database, never the real one
    u, _ = enrolled(db, "admin")
    u.locked_until = datetime(2099, 1, 1, tzinfo=UTC)
    db.commit()
    assert cli.main(["reset-mfa", "--username", "admin"]) == 0
    db.expire_all()
    got = db.get(User, u.id)
    assert got is not None and got.mfa_enabled_at is None and got.locked_until is None
    assert cli.main(["reset-mfa", "--username", "nobody"]) == 1


def test_session_endpoints_need_a_session(client: TestClient) -> None:
    assert client.get(MFA).status_code == 401
    assert client.post(f"{MFA}/backup-codes", json={"code": "123456"}).status_code == 401


def test_qr_secret_never_reaches_the_audit_log(client: TestClient, db: Session) -> None:
    _, secret, h = signed_in_with_2fa(client, db)
    fresh = client.post(f"{MFA}/reenroll", headers=h, json={"code": now_code(secret, 1)}).json()["secret_b32"]
    text = " ".join(str(a.diff) for a in db.scalars(select(AuditLog)))
    assert fresh not in text
