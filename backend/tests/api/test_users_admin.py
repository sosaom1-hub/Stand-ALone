"""User management (SPEC §16.4, P6.2): create, change role, (de)activate, unlock, reset password."""

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import AuditLog, User, UserSession
from tests.api.test_auth import login
from tests.factories import PASSWORD, make_user

API = "/api/v1/users"


def admin(client: TestClient, db: Session, username: str = "boss") -> dict[str, str]:
    make_user(db, username=username, role="admin")
    return {"X-CSRF-Token": login(client, username)}


def create(client: TestClient, h: dict[str, str], **body: Any) -> Any:
    return client.post(
        API, headers=h, json={"username": "Somsri", "display_name": "สมศรี", "role": "it_support", **body}
    )


def test_create_gives_a_one_time_temporary_password(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = create(client, h, email="somsri@example.local")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["user"]["username"] == "somsri"  # stored lower-case
    assert body["user"]["role"] == "it_support"
    assert body["user"]["must_change_password"] is True
    temp = body["temporary_password"]
    assert len(temp) >= 12
    # the new person can log in with it, then has to change it
    client.post("/api/v1/auth/logout", headers=h)
    r = client.post("/api/v1/auth/login", json={"username": "somsri", "password": temp})
    assert r.status_code == 200
    assert r.json()["user"]["must_change_password"] is True
    entry = db.scalars(
        select(AuditLog).where(AuditLog.action == "created", AuditLog.table_name == "users")
    ).one()
    assert temp not in str(entry.diff)  # never log the password


def test_create_rejects_duplicates_and_bad_input(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    assert create(client, h).status_code == 201
    r = create(client, h, username="SOMSRI")
    assert r.status_code == 409 and r.json()["error"]["code"] == "USERNAME_TAKEN"
    assert create(client, h, username="no spaces").status_code == 422
    assert create(client, h, username="x2", role="root").status_code == 422
    assert create(client, h, username="x3", role="editor").status_code == 422  # old role names are gone


def test_list_shows_state_for_the_admin_page(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    u = make_user(db, username="locked1", role="it_operator")
    u.failed_logins, u.locked_until = 5, datetime.now(UTC) + timedelta(minutes=10)
    db.commit()
    rows = {x["username"]: x for x in client.get(API, headers=h).json()}
    assert rows["locked1"]["locked"] is True
    assert rows["boss"]["locked"] is False
    assert rows["boss"]["last_seen_at"] is not None  # signed in right now


def test_change_role_and_name(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    uid = create(client, h).json()["user"]["id"]
    r = client.patch(f"{API}/{uid}", headers=h, json={"role": "it_system", "display_name": "สมศรี ใจดี"})
    assert r.status_code == 200, r.text
    assert (r.json()["role"], r.json()["display_name"]) == ("it_system", "สมศรี ใจดี")
    assert (
        db.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(AuditLog.action == "updated", AuditLog.table_name == "users")
        )
        == 1
    )


def test_deactivating_signs_the_person_out_everywhere(client: TestClient, db: Session) -> None:
    make_user(db, username="worker", role="it_support")
    login(client, "worker")
    client.cookies.clear()
    h = admin(client, db)
    worker = db.scalars(select(User).where(User.username == "worker")).one()
    assert (
        db.scalar(select(func.count()).select_from(UserSession).where(UserSession.user_id == worker.id)) == 1
    )
    r = client.patch(f"{API}/{worker.id}", headers=h, json={"is_active": False})
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert (
        db.scalar(select(func.count()).select_from(UserSession).where(UserSession.user_id == worker.id)) == 0
    )
    client.cookies.clear()
    assert (
        client.post("/api/v1/auth/login", json={"username": "worker", "password": PASSWORD}).status_code
        == 401
    )


def test_admin_cannot_demote_or_deactivate_themselves(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    make_user(db, username="boss2", role="admin")  # so this isn't about the last admin
    me = db.scalars(select(User).where(User.username == "boss")).one()
    for change in ({"role": "it_system"}, {"is_active": False}):
        r = client.patch(f"{API}/{me.id}", headers=h, json=change)
        assert r.status_code == 409 and r.json()["error"]["code"] == "SELF_CHANGE", change
    assert client.patch(f"{API}/{me.id}", headers=h, json={"display_name": "หัวหน้า"}).status_code == 200


def test_the_last_active_admin_stays(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    me = db.scalars(select(User).where(User.username == "boss")).one()
    r = client.patch(f"{API}/{me.id}", headers=h, json={"role": "it_operator"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "LAST_ADMIN"
    # an inactive admin doesn't count
    other = make_user(db, username="old-admin", role="admin")
    other.is_active = False
    db.commit()
    r = client.patch(f"{API}/{me.id}", headers=h, json={"is_active": False})
    assert r.status_code == 409 and r.json()["error"]["code"] == "LAST_ADMIN"


def test_unlock_and_reset_password(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    u = make_user(db, username="forgetful", role="it_operator")
    u.failed_logins, u.locked_until = 5, datetime.now(UTC) + timedelta(minutes=10)
    db.commit()
    r = client.post(f"{API}/{u.id}/unlock", headers=h)
    assert r.status_code == 200 and r.json()["locked"] is False
    r = client.post(f"{API}/{u.id}/reset-password", headers=h)
    assert r.status_code == 200
    temp = r.json()["temporary_password"]
    db.expire_all()
    assert db.get(User, u.id).must_change_password is True  # type: ignore[union-attr]
    client.cookies.clear()
    assert (
        client.post("/api/v1/auth/login", json={"username": "forgetful", "password": PASSWORD}).status_code
        == 401
    )
    assert (
        client.post("/api/v1/auth/login", json={"username": "forgetful", "password": temp}).status_code == 200
    )


def test_unknown_user_is_404(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = client.patch(f"{API}/00000000-0000-0000-0000-000000000000", headers=h, json={"role": "admin"})
    assert r.status_code == 404


def test_a_role_change_signs_the_person_out_everywhere(client: TestClient, db: Session) -> None:
    """SPEC §33 H3: the new role starts from a fresh sign-in; renaming alone keeps the sessions."""
    make_user(db, username="worker", role="it_system")
    login(client, "worker")
    client.cookies.clear()
    h = admin(client, db)
    worker = db.scalars(select(User).where(User.username == "worker")).one()

    def sessions() -> int:
        return (
            db.scalar(select(func.count()).select_from(UserSession).where(UserSession.user_id == worker.id))
            or 0
        )

    assert client.patch(f"{API}/{worker.id}", headers=h, json={"display_name": "Worker 2"}).status_code == 200
    assert sessions() == 1
    assert client.patch(f"{API}/{worker.id}", headers=h, json={"role": "it_operator"}).status_code == 200
    assert sessions() == 0


def test_the_va_prefix_is_kept_for_dbops_va_accounts(client: TestClient, db: Session) -> None:
    """D3.5 follow-up: a person named va-* would fall under VA_ALLOW_IPS and expiry; only the CLI
    makes them."""
    import pytest

    from app.seed.admin import create_admin

    h = admin(client, db)
    for name in ("va-it_support", " VA-Somsri "):
        r = create(client, h, username=name)
        assert r.status_code == 422, r.text
        assert r.json()["error"]["code"] == "RESERVED_USERNAME"
    assert db.scalar(select(func.count()).select_from(User).where(User.username.startswith("va-"))) == 0
    assert create(client, h, username="vanida").status_code == 201  # only the "va-" prefix
    with pytest.raises(ValueError, match="va-"):
        create_admin(db, "va-root")
