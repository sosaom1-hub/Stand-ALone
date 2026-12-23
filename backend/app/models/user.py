import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Identity,
    LargeBinary,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, INET, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models.encrypted import EncryptedText

ROLES = ("admin", "editor", "viewer")


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("role IN ('admin','it_system','it_support','it_operator')", name="ck_users_role"),
        CheckConstraint("auth_source IN ('local','ad')", name="ck_users_auth_source"),
        CheckConstraint("username = lower(username)", name="ck_users_username_lower"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    display_name: Mapped[str] = mapped_column(String(128))
    email: Mapped[str | None] = mapped_column(EncryptedText)
    auth_source: Mapped[str] = mapped_column(String(8), default="local", server_default="local")
    password_hash: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16))
    is_active: Mapped[bool] = mapped_column(default=True, server_default="true")
    must_change_password: Mapped[bool] = mapped_column(default=False, server_default="false")
    failed_logins: Mapped[int] = mapped_column(default=0, server_default="0")
    locked_until: Mapped[datetime | None]
    last_login_at: Mapped[datetime | None]
    # §53.5: None = never. Deferred, so a server still on 0055 can read users until the DB is upgraded
    expires_at: Mapped[datetime | None] = mapped_column(deferred=True)
    # 2FA: TOTP secret encrypted (app/crypto.py, label "itops-mfa-v1"); last step used (replay)
    mfa_secret_enc: Mapped[bytes | None] = mapped_column(LargeBinary)
    mfa_enabled_at: Mapped[datetime | None]
    mfa_last_step: Mapped[int | None] = mapped_column(BigInteger)
    # the sites an IT Support / Operator works on; empty = every site (app/auth/site_scope.py)
    site_ids: Mapped[list[uuid.UUID]] = mapped_column(ARRAY(Uuid), default=list, server_default="{}")
    # Entra object id + tenant, bound at first SSO sign-in, then the only match
    oidc_oid: Mapped[str | None] = mapped_column(String(36), unique=True)
    oidc_tid: Mapped[str | None] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class UserSession(Base):
    __tablename__ = "sessions"

    # sha256(token) — the raw token only ever lives in the user's cookie.
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # CSRF token is not a credential on its own (useless without the cookie), so stored as-is
    # to let /auth/me hand it back after a page reload.
    csrf_token: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    last_seen_at: Mapped[datetime]
    ip: Mapped[str | None] = mapped_column(INET)
    user_agent: Mapped[str | None] = mapped_column(String(256))
    # where this tab is: a page name, and the floor when the page is "floor"
    presence_view: Mapped[str | None] = mapped_column(Text)
    presence_floor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("floors.id", ondelete="SET NULL"))


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    table_name: Mapped[str] = mapped_column(String(64))
    row_id: Mapped[str | None] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(32))
    diff: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    ip: Mapped[str | None] = mapped_column(INET)


class MfaBackupCode(Base):
    """One of ten one-time recovery codes, argon2-hashed."""

    __tablename__ = "mfa_backup_codes"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    code_hash: Mapped[str] = mapped_column(Text)
    used_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class MfaChallenge(Base):
    """Password passed, second step pending: 5 minutes, one IP, 5 tries, used once. No session exists yet."""

    __tablename__ = "mfa_challenges"
    __table_args__ = (
        CheckConstraint("purpose IN ('login', 'setup', 'reenroll')", name="ck_mfa_challenges_purpose"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # sha256 of the token
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    purpose: Mapped[str] = mapped_column(String(8))
    ip: Mapped[str | None] = mapped_column(INET)
    attempts: Mapped[int] = mapped_column(default=0, server_default="0")
    expires_at: Mapped[datetime]
    pending_secret_enc: Mapped[bytes | None] = mapped_column(LargeBinary)  # setup: the secret being confirmed
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class TrustedDevice(Base):
    """A browser that skips the second step for 30 days ("จำเครื่องนี้"). Only the cookie's sha256 is kept."""

    __tablename__ = "trusted_devices"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    last_used_at: Mapped[datetime | None]
    user_agent: Mapped[str | None] = mapped_column(String(256))
    ip: Mapped[str | None] = mapped_column(INET)
