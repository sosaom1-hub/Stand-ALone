"""Alerts by email (Phase 8): what Admin chose, and the outbox the monitoring process sends from."""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, LargeBinary, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class NotifySettings(Base):
    """One row (id = 1). The SMTP account and password are not here: they live in backend/.env."""

    __tablename__ = "notify_settings"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_notify_settings_single"),
        CheckConstraint("min_severity IN ('down', 'warn')", name="ck_notify_settings_severity"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, default=1)
    enabled: Mapped[bool] = mapped_column(default=True, server_default="true")
    sender: Mapped[str] = mapped_column(String(254), default="", server_default="")
    recipients: Mapped[list[str]] = mapped_column(ARRAY(String(254)), default=list)
    min_severity: Mapped[str] = mapped_column(String(8), default="down", server_default="down")
    on_resolve: Mapped[bool] = mapped_column(default=True, server_default="true")
    # a Teams Workflows webhook, encrypted (anyone with the address can post to the channel)
    teams_enabled: Mapped[bool] = mapped_column(default=False, server_default="false")
    teams_url_enc: Mapped[bytes | None] = mapped_column(LargeBinary)
    teams_url_hint: Mapped[str | None] = mapped_column(String(8))
    # a Discord webhook, encrypted the same way
    discord_enabled: Mapped[bool] = mapped_column(default=False, server_default="false")
    discord_url_enc: Mapped[bytes | None] = mapped_column(LargeBinary)
    discord_url_hint: Mapped[str | None] = mapped_column(String(8))
    version: Mapped[int] = mapped_column(default=1, server_default="1")
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    __mapper_args__ = {"version_id_col": version}


class NotifyOutbox(Base):
    """A mail to send, written in the same transaction as the alert it is about."""

    __tablename__ = "notify_outbox"
    __table_args__ = (
        CheckConstraint("event IN ('opened', 'resolved', 'test', 'reminder')", name="ck_notify_outbox_event"),
        CheckConstraint("status IN ('pending', 'sent', 'failed', 'expired')", name="ck_notify_outbox_status"),
        CheckConstraint("channel IN ('email', 'teams', 'discord')", name="ck_notify_outbox_channel"),
        Index("ix_notify_outbox_due", "status", "next_try_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    alert_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("alerts.id", ondelete="SET NULL"))
    event: Mapped[str] = mapped_column(String(10))
    channel: Mapped[str] = mapped_column(
        String(8), default="email", server_default="email"
    )  # teams, discord: body is JSON
    sender: Mapped[str] = mapped_column(String(254))
    recipients: Mapped[list[str]] = mapped_column(ARRAY(String(254)))
    subject: Mapped[str] = mapped_column(String(300))
    body: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(8), default="pending", server_default="pending")
    attempts: Mapped[int] = mapped_column(default=0, server_default="0")
    last_error: Mapped[str] = mapped_column(Text, default="", server_default="")
    next_try_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    sent_at: Mapped[datetime | None]
