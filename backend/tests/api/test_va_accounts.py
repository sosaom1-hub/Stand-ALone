"""SPEC §53.5 D3.5: time-limited accounts for a VA test (`dbops va-accounts`), refused on production
unless asked for; an expired account cannot sign in and its sessions stop; VA_ALLOW_IPS keeps va-*
accounts to the testers' addresses (nobody skips the throttle or the lock - Lead 2026-12-11).
Addresses are documentation ranges only."""

from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from app.auth.permissions import ROLES
from app.config import get_settings
from app.dbops import va
from app.dbops.__main__ import main
from app.models import AuditLog, User, UserSession
from tests.factories import PASSWORD, make_user

LOGIN = "/api/v1/auth/login"
TESTER, ELSEWHERE = "198.51.100.7", "203.0.113.9"  # RFC 5737 documentation addresses


@pytest.fixture
def from_ip(monkeypatch: pytest.MonkeyPatch) -> "list[str]":
    """the test client has no address: the login sees the first item of this list"""
    ip = [TESTER]
    monkeypatch.setattr("app.api.auth._ip", lambda _: ip[0])
    return ip


def _reasons(db: Session) -> list[str]:
    db.expire_all()
    rows = db.scalars(select(AuditLog).where(AuditLog.action == "login_failed").order_by(AuditLog.id))
    return [r.diff["reason"] for r in rows if r.diff]


def test_one_account_per_role_until_the_end_of_that_day(db: Session) -> None:
    now = datetime(2026, 12, 11, 3, 0, tzinfo=UTC)
    made = va.create(db, date(2026, 12, 18), now=now)
    assert sorted(made) == sorted(f"va-{r}" for r in ROLES)
    assert all(len(pw) >= 20 for pw in made.values())
    users = {u.username: u for u in db.scalars(select(User).where(User.username.startswith("va-")))}
    assert {u.role for u in users.values()} == set(ROLES)
    assert {u.expires_at for u in users.values()} == {
        datetime(2026, 12, 18, 16, 59, 59, tzinfo=UTC)
    }  # 23:59:59 TZ
    logged = db.scalars(select(AuditLog).where(AuditLog.action == "va_account_created")).all()
    assert len(logged) == len(ROLES)
    assert not any(
        pw in str(a.diff) for a in logged for pw in made.values()
    )  # the password is shown once, never kept

    again = va.create(
        db, date(2026, 12, 20), roles=["it_support"], now=now
    )  # a new password and date, same account
    assert list(again) == ["va-it_support"] and again["va-it_support"] != made["va-it_support"]
    assert db.scalar(select(func.count()).select_from(User).where(User.username.startswith("va-"))) == len(
        ROLES
    )


def test_the_date_must_be_soon_and_in_the_future(db: Session) -> None:
    now = datetime(2026, 12, 11, 3, 0, tzinfo=UTC)
    with pytest.raises(ValueError):
        va.create(db, date(2026, 12, 10), now=now)
    with pytest.raises(ValueError):
        va.create(db, date(2027, 1, 30), now=now)  # more than 30 days: a VA account never lives long


def test_production_is_refused_unless_asked_for(
    db: Session, engine: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr("app.dbops.__main__.get_engine", lambda: engine)  # never the DATABASE_URL of .env
    monkeypatch.setattr(get_settings(), "app_env", "production")
    until = (datetime.now(UTC) + timedelta(days=3)).date().isoformat()
    assert main(["va-accounts", "--until", until]) == 2
    assert "production" in capsys.readouterr().err
    assert db.scalars(select(User).where(User.username.startswith("va-"))).all() == []
    assert main(["va-accounts", "--until", until, "--roles", "it_operator", "--allow-production"]) == 0
    out = capsys.readouterr().out
    assert "va-it_operator" in out


def test_an_expired_account_cannot_sign_in_and_its_session_stops(client: TestClient, db: Session) -> None:
    u = make_user(
        db, username="va-it_support", role="it_support", expires_at=datetime.now(UTC) + timedelta(hours=1)
    )
    r = client.post(LOGIN, json={"username": u.username, "password": PASSWORD})
    assert r.status_code == 200, r.text
    assert client.get("/api/v1/auth/me").status_code == 200

    u.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db.commit()
    assert client.get("/api/v1/auth/me").status_code == 401
    db.expire_all()
    assert db.scalars(select(UserSession).where(UserSession.user_id == u.id)).all() == []
    assert db.scalars(select(AuditLog).where(AuditLog.action == "session_expired")).one().row_id == str(u.id)
    r = client.post(LOGIN, json={"username": u.username, "password": PASSWORD})
    assert r.status_code == 401
    assert _reasons(db) == ["expired"]


def test_va_accounts_sign_in_only_from_the_allowed_addresses(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch, from_ip: list[str]
) -> None:
    make_user(db, username="va-it_operator", role="it_operator")
    make_user(db, username="somchai")
    monkeypatch.setattr(get_settings(), "va_allow_ips", f"{TESTER}, 192.0.2.0/24")
    from_ip[0] = ELSEWHERE
    assert client.post(LOGIN, json={"username": "va-it_operator", "password": PASSWORD}).status_code == 401
    assert _reasons(db) == ["va_ip"]
    assert (
        client.post(LOGIN, json={"username": "somchai", "password": PASSWORD}).status_code == 200
    )  # others: as before
    for ip in (TESTER, "192.0.2.44"):
        from_ip[0] = ip
        assert (
            client.post(LOGIN, json={"username": "va-it_operator", "password": PASSWORD}).status_code == 200
        )


def test_without_the_setting_va_accounts_sign_in_as_usual(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch, from_ip: list[str]
) -> None:
    monkeypatch.setattr(get_settings(), "va_allow_ips", "")
    make_user(db, username="va-it_operator", role="it_operator")
    from_ip[0] = ELSEWHERE
    assert client.post(LOGIN, json={"username": "va-it_operator", "password": PASSWORD}).status_code == 200


def test_expire_now_closes_every_va_account(client: TestClient, db: Session) -> None:
    va.create(db, (datetime.now(UTC) + timedelta(days=2)).date())
    make_user(db, username="somchai")
    assert sorted(va.expire(db)) == sorted(f"va-{r}" for r in ROLES)
    db.expire_all()
    now = datetime.now(UTC)
    assert all(
        u.expires_at is not None and u.expires_at <= now
        for u in db.scalars(select(User).where(User.username.startswith("va-")))
    )
    assert db.scalars(select(User).where(User.username == "somchai")).one().expires_at is None
    assert len(db.scalars(select(AuditLog).where(AuditLog.action == "va_account_expired")).all()) == len(
        ROLES
    )
