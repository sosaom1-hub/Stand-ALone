from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.auth.sessions import COOKIE_NAME
from app.models import AuditLog, User, UserSession
from tests.factories import PASSWORD, make_user


def login(client: TestClient, username: str = "somchai", password: str = PASSWORD) -> str:
    r = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return str(r.json()["csrf_token"])


# ---- login ---------------------------------------------------------------


def test_login_sets_hardened_cookie_and_me_works(client: TestClient, db: Session) -> None:
    make_user(db)
    r = client.post("/api/v1/auth/login", json={"username": "SomChai ", "password": PASSWORD})
    assert r.status_code == 200
    body = r.json()
    assert body["user"]["username"] == "somchai"
    assert body["user"]["role"] == "it_system"
    assert "password_hash" not in body["user"]
    assert body["csrf_token"]
    cookie = r.headers["set-cookie"].lower()
    assert f"{COOKIE_NAME}=" in cookie and "httponly" in cookie and "samesite=strict" in cookie
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["username"] == "somchai"
    assert me.json()["csrf_token"] == body["csrf_token"]


def test_session_token_is_stored_hashed(client: TestClient, db: Session) -> None:
    make_user(db)
    login(client)
    token = client.cookies[COOKIE_NAME]
    ids = db.scalars(select(UserSession.id)).all()
    assert len(ids) == 1 and ids[0] != token and token not in ids[0]


def test_wrong_password_and_unknown_user_look_identical(client: TestClient, db: Session) -> None:
    make_user(db)
    a = client.post("/api/v1/auth/login", json={"username": "somchai", "password": "wrong-password"})
    b = client.post("/api/v1/auth/login", json={"username": "nobody", "password": "wrong-password"})
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json()
    assert a.json()["error"]["code"] == "AUTH_FAILED"


def test_inactive_user_cannot_login(client: TestClient, db: Session) -> None:
    make_user(db, is_active=False)
    r = client.post("/api/v1/auth/login", json={"username": "somchai", "password": PASSWORD})
    assert r.status_code == 401


def test_lockout_after_five_failures_then_unlocks(client: TestClient, db: Session) -> None:
    make_user(db)
    for _ in range(5):
        client.post("/api/v1/auth/login", json={"username": "somchai", "password": "nope-nope-nope"})
    # correct password is still refused while locked
    r = client.post("/api/v1/auth/login", json={"username": "somchai", "password": PASSWORD})
    assert r.status_code == 401
    u = db.scalars(select(User)).one()
    db.refresh(u)
    assert u.locked_until is not None and u.locked_until > datetime.now(UTC) + timedelta(minutes=14)
    # lock expires
    db.execute(text("UPDATE users SET locked_until = now() - interval '1 second'"))
    db.commit()
    login(client)


def test_validation_error_does_not_echo_password(client: TestClient) -> None:
    r = client.post("/api/v1/auth/login", json={"username": "", "password": "Secret-Echo-123"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "Secret-Echo-123" not in r.text


# ---- session / csrf ------------------------------------------------------


def test_me_requires_session(client: TestClient) -> None:
    r = client.get("/api/v1/auth/me")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "NOT_AUTHENTICATED"


def test_logout_requires_csrf_and_revokes_session(client: TestClient, db: Session) -> None:
    make_user(db)
    csrf = login(client)
    assert client.post("/api/v1/auth/logout").status_code == 403
    assert client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": "forged"}).status_code == 403
    r = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf})
    assert r.status_code == 204
    assert db.scalar(select(UserSession.id)) is None
    assert client.get("/api/v1/auth/me").status_code == 401


def test_idle_session_expires_after_8_hours(client: TestClient, db: Session) -> None:
    make_user(db)
    login(client)
    db.execute(text("UPDATE sessions SET last_seen_at = now() - interval '8 hours 1 minute'"))
    db.commit()
    assert client.get("/api/v1/auth/me").status_code == 401
    assert db.scalar(select(UserSession.id)) is None  # expired session is purged


def test_deactivated_user_loses_existing_session(client: TestClient, db: Session) -> None:
    make_user(db)
    login(client)
    db.execute(text("UPDATE users SET is_active = false"))
    db.commit()
    assert client.get("/api/v1/auth/me").status_code == 401


# ---- forced password change ---------------------------------------------


def test_must_change_password_blocks_other_endpoints(client: TestClient, db: Session) -> None:
    make_user(db, role="admin", must_change_password=True)
    csrf = login(client)
    assert client.get("/api/v1/auth/me").json()["user"]["must_change_password"] is True
    r = client.get("/api/v1/users")
    assert r.status_code == 403 and r.json()["error"]["code"] == "PASSWORD_CHANGE_REQUIRED"

    h = {"X-CSRF-Token": csrf}
    bad = client.post(
        "/api/v1/auth/change-password",
        headers=h,
        json={"current_password": "wrong", "new_password": "Another-Strong-99"},
    )
    assert bad.status_code == 401
    weak = client.post(
        "/api/v1/auth/change-password",
        headers=h,
        json={"current_password": PASSWORD, "new_password": "short"},
    )
    assert weak.status_code == 422
    ok = client.post(
        "/api/v1/auth/change-password",
        headers=h,
        json={"current_password": PASSWORD, "new_password": "Another-Strong-99"},
    )
    assert ok.status_code == 204
    assert client.get("/api/v1/users").status_code == 200


def test_password_change_revokes_other_sessions(client: TestClient, db: Session) -> None:
    make_user(db)
    other = TestClient(client.app)
    login(other)
    csrf = login(client)
    r = client.post(
        "/api/v1/auth/change-password",
        headers={"X-CSRF-Token": csrf},
        json={"current_password": PASSWORD, "new_password": "Another-Strong-99"},
    )
    assert r.status_code == 204
    assert client.get("/api/v1/auth/me").status_code == 200
    assert other.get("/api/v1/auth/me").status_code == 401


# ---- audit ---------------------------------------------------------------


def test_logins_are_audited_without_secrets(client: TestClient, db: Session) -> None:
    make_user(db)
    client.post("/api/v1/auth/login", json={"username": "somchai", "password": "wrong-password"})
    login(client)
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id)).all()
    assert [r.action for r in rows] == ["login_failed", "login"]
    dump = " ".join(str(r.diff) for r in rows)
    assert "wrong-password" not in dump and PASSWORD not in dump


def test_an_address_that_keeps_failing_waits(db: Session) -> None:
    """SPEC §33 H1: 20 failures from one address in 10 minutes (any accounts) → 429; other addresses go on."""
    from datetime import UTC, datetime, timedelta

    from app.api.auth import throttle
    from app.errors import ApiError
    from app.models import AuditLog

    now = datetime.now(UTC)
    for i in range(19):
        db.add(AuditLog(action="login_failed", table_name="users", ip="10.0.0.5", diff={"username": f"u{i}"}))
    db.add(AuditLog(action="login_failed", table_name="users", ip="10.0.0.5", at=now - timedelta(minutes=11)))
    db.commit()
    throttle(db, "10.0.0.5", now)  # 19 in the window: still allowed
    db.add(AuditLog(action="mfa_failed", table_name="users", ip="10.0.0.5"))
    db.commit()
    with pytest.raises(ApiError) as e:
        throttle(db, "10.0.0.5", now)
    assert e.value.status == 429
    throttle(db, "10.0.0.6", now)
    throttle(db, None, now)
