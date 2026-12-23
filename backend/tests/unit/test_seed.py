import pytest
from sqlalchemy.orm import Session

from app.auth.passwords import verify_password
from app.seed.admin import AdminExistsError, create_admin


def test_create_admin_with_temporary_password(db: Session) -> None:
    pw = create_admin(db, "Admin")
    from app.models import User

    u = db.query(User).one()
    assert u.username == "admin" and u.role == "admin" and u.must_change_password
    assert u.password_hash and verify_password(u.password_hash, pw)
    assert len(pw) >= 16


def test_create_admin_refuses_duplicate(db: Session) -> None:
    create_admin(db, "admin")
    with pytest.raises(AdminExistsError):
        create_admin(db, "admin")


def test_create_admin_with_chosen_password(db: Session) -> None:
    from app.models import User

    pw = create_admin(db, "admin", password="Demo@1234")
    assert pw == "Demo@1234"
    u = db.query(User).one()
    assert u.password_hash and verify_password(u.password_hash, "Demo@1234")
    assert u.must_change_password  # a known default must be replaced at first login


def test_reset_admin_password_unlocks_and_revokes_sessions(db: Session) -> None:
    from datetime import UTC, datetime, timedelta

    from app.auth.sessions import create_session
    from app.models import AuditLog, User, UserSession
    from app.seed.admin import reset_password

    create_admin(db, "admin")
    u = db.query(User).one()
    u.locked_until = datetime.now(UTC) + timedelta(minutes=10)
    u.failed_logins = 3
    create_session(db, u, None, None)
    db.commit()

    reset_password(db, "ADMIN", "Demo@1234")

    db.refresh(u)
    assert u.password_hash and verify_password(u.password_hash, "Demo@1234")
    assert u.must_change_password and u.locked_until is None and u.failed_logins == 0
    assert db.query(UserSession).count() == 0
    assert db.query(AuditLog).filter_by(action="password_reset").count() == 1


def test_reset_password_unknown_user(db: Session) -> None:
    from app.seed.admin import UserNotFoundError, reset_password

    with pytest.raises(UserNotFoundError):
        reset_password(db, "ghost", "Demo@1234")


def test_reset_password_without_forced_change(db: Session) -> None:
    from app.models import AuditLog, User
    from app.seed.admin import reset_password

    create_admin(db, "admin")
    reset_password(db, "admin", "Demo@1234", force_change=False)

    u = db.query(User).one()
    assert u.password_hash and verify_password(u.password_hash, "Demo@1234")
    assert not u.must_change_password
    log = db.query(AuditLog).filter_by(action="password_reset").one()
    assert log.diff == {"username": "admin", "via": "seed", "force_change": False}


def test_cli_reset_password_no_force_change(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.models import User
    from app.seed.__main__ import main

    create_admin(db, "admin")
    monkeypatch.setattr("app.seed.__main__.get_engine", lambda: db.get_bind())
    monkeypatch.setenv("SEED_PASSWORD", "Demo@1234")
    assert main(["reset-password", "--username", "admin", "--no-force-change"]) == 0

    db.expire_all()
    assert not db.query(User).one().must_change_password
