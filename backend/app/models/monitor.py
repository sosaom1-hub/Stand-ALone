import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Identity,
    Index,
    Numeric,
    SmallInteger,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

CHECK_KINDS = ("icmp", "tcp", "http", "zabbix")  # zabbix: written by zabbix-bridge, never probed
MIN_INTERVAL_S = 30  # never probe a device more often than every 30 s


class MonitorCheck(Base):
    __tablename__ = "monitor_checks"
    __table_args__ = (
        CheckConstraint(f"kind IN {CHECK_KINDS}", name="ck_checks_kind"),
        CheckConstraint(f"interval_s >= {MIN_INTERVAL_S}", name="ck_checks_interval"),
        CheckConstraint("port IS NULL OR (port BETWEEN 1 AND 65535)", name="ck_checks_port"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(8))
    target: Mapped[str] = mapped_column(String(253))
    port: Mapped[int | None]
    path: Mapped[str | None] = mapped_column(String(512))
    interval_s: Mapped[int] = mapped_column(default=60, server_default="60")
    timeout_ms: Mapped[int] = mapped_column(default=2000, server_default="2000")
    fail_threshold: Mapped[int] = mapped_column(default=3, server_default="3")
    warn_latency_ms: Mapped[int] = mapped_column(default=200, server_default="200")
    enabled: Mapped[bool] = mapped_column(default=True, server_default="true")
    version: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    __mapper_args__ = {"version_id_col": version}


class CheckResult(Base):
    __tablename__ = "check_results"
    __table_args__ = (Index("ix_check_results_check_at", "check_id", "at"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    check_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("monitor_checks.id", ondelete="CASCADE"))
    at: Mapped[datetime] = mapped_column(server_default=func.now())
    ok: Mapped[bool]
    latency_ms: Mapped[float | None] = mapped_column(Numeric(10, 2, asdecimal=False))
    detail: Mapped[str] = mapped_column(Text, default="", server_default="")


STATUSES = ("ok", "warn", "down", "nodata", "maintenance")


class AssetStatus(Base):
    """Current status of one asset, written by the monitoring process (and the 'run now' button)."""

    __tablename__ = "asset_status"
    __table_args__ = (CheckConstraint(f"status IN {STATUSES}", name="ck_asset_status_status"),)

    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), primary_key=True)
    status: Mapped[str] = mapped_column(String(12))
    since: Mapped[datetime] = mapped_column(server_default=func.now())
    last_check_at: Mapped[datetime | None]
    reason: Mapped[str] = mapped_column(Text, default="", server_default="")


class MonitorHeartbeat(Base):
    """A single row the monitoring process refreshes every few seconds, so the UI can tell it is running."""

    __tablename__ = "monitor_heartbeat"
    __table_args__ = (CheckConstraint("id = 1", name="ck_monitor_heartbeat_single"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, default=1)
    beat_at: Mapped[datetime]
    started_at: Mapped[datetime]
    pid: Mapped[int]
    host: Mapped[str] = mapped_column(String(255), default="", server_default="")
    checks: Mapped[int] = mapped_column(default=0, server_default="0")


SEVERITIES = ("down", "warn", "info")
ALERT_STATES = ("open", "ack", "resolved")


class Alert(Base):
    """One problem with one asset. At most one unresolved alert per dedup_key (DB-enforced)."""

    __tablename__ = "alerts"
    __table_args__ = (
        CheckConstraint(f"severity IN {SEVERITIES}", name="ck_alerts_severity"),
        CheckConstraint(f"state IN {ALERT_STATES}", name="ck_alerts_state"),
        Index("uq_alerts_dedup_unresolved", "dedup_key", unique=True, postgresql_where="state <> 'resolved'"),
        Index("ix_alerts_state_opened", "state", "opened_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    check_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("monitor_checks.id", ondelete="SET NULL"))
    severity: Mapped[str] = mapped_column(String(8))
    title: Mapped[str] = mapped_column(String(300))
    detail: Mapped[str] = mapped_column(Text, default="", server_default="")
    state: Mapped[str] = mapped_column(String(10), default="open", server_default="open")
    opened_at: Mapped[datetime] = mapped_column(server_default=func.now())
    acked_at: Mapped[datetime | None]
    acked_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    resolved_at: Mapped[datetime | None]
    resolved_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id")
    )  # NULL = closed by itself
    dedup_key: Mapped[str] = mapped_column(String(120))
    note: Mapped[str | None] = mapped_column(Text)


class MaintenanceWindow(Base):
    """Planned work on one asset or a whole floor: status reads 'maintenance' and no alert opens."""

    __tablename__ = "maintenance_windows"
    __table_args__ = (
        CheckConstraint("ends_at > starts_at", name="ck_mw_range"),
        CheckConstraint("(asset_id IS NULL) <> (floor_id IS NULL)", name="ck_mw_target"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    asset_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("assets.id", ondelete="CASCADE"), index=True
    )
    floor_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("floors.id", ondelete="CASCADE"), index=True
    )
    starts_at: Mapped[datetime]
    ends_at: Mapped[datetime]
    reason: Mapped[str] = mapped_column(String(500))
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    cancelled_at: Mapped[datetime | None]  # cancelled, not deleted: the history stays
    cancelled_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class CheckRollup(Base):
    """One check, one hour: kept for charts and uptime after raw results are purged (30 days)."""

    __tablename__ = "check_rollups_hourly"

    check_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("monitor_checks.id", ondelete="CASCADE"), primary_key=True
    )
    hour: Mapped[datetime] = mapped_column(primary_key=True)
    samples: Mapped[int]
    ok_samples: Mapped[int]
    avg_latency_ms: Mapped[float | None] = mapped_column(Numeric(10, 2, asdecimal=False))
