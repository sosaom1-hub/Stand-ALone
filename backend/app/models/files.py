import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, Numeric, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models.location import M


class Attachment(Base):
    """A stored file. Bytes live under settings.upload_dir/<storage_name>; never served by filename."""

    __tablename__ = "attachments"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    owner_type: Mapped[str] = mapped_column(String(32))
    owner_id: Mapped[uuid.UUID]
    kind: Mapped[str] = mapped_column(String(32))
    filename: Mapped[str] = mapped_column(String(255))  # display only
    mime: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    storage_name: Mapped[str] = mapped_column(String(64), unique=True)
    width_px: Mapped[int | None]
    height_px: Mapped[int | None]
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class FloorPlanImage(Base):
    """A background plan drawn under a floor. Placed in floor metres; may extend past the floor edges."""

    __tablename__ = "floor_plan_images"
    __table_args__ = (
        CheckConstraint("opacity >= 0 AND opacity <= 1", name="ck_plan_images_opacity"),
        CheckConstraint("width_m > 0 AND depth_m > 0", name="ck_plan_images_size"),
        Index(
            "uq_plan_images_one_active",
            "floor_id",
            unique=True,
            postgresql_where=text("is_active"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    floor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("floors.id", ondelete="CASCADE"), index=True)
    attachment_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("attachments.id", ondelete="RESTRICT"))
    x_m: Mapped[float] = mapped_column(M)
    y_m: Mapped[float] = mapped_column(M)
    width_m: Mapped[float] = mapped_column(M)
    depth_m: Mapped[float] = mapped_column(M)
    opacity: Mapped[float] = mapped_column(Numeric(3, 2, asdecimal=False), default=0.5, server_default="0.5")
    is_active: Mapped[bool] = mapped_column(default=True, server_default="true")
    version: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    __mapper_args__ = {"version_id_col": version}


class ImportJob(Base):
    """One uploaded register file: its dry-run report, then (once) its commit."""

    __tablename__ = "import_jobs"
    __table_args__ = (
        CheckConstraint("status IN ('dry_run', 'committed')", name="ck_import_jobs_status"),
        Index(
            "uq_import_jobs_committed_sha",
            "sha256",
            unique=True,
            postgresql_where=text("status = 'committed'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(32), default="assets", server_default="assets")
    filename: Mapped[str] = mapped_column(String(255))
    sha256: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), default="dry_run", server_default="dry_run")
    report: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    committed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    committed_at: Mapped[datetime | None]
