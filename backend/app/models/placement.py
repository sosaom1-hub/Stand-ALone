import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Numeric, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

PLACEMENT_MODES = ("floor", "rack_u", "container", "unplaced")
MOUNTS = ("floor", "desk", "wall", "ceiling")
M = Numeric(7, 3, asdecimal=False)


class Rack(Base):
    """Extra data for container assets (rack / mini rack). The rack itself is an asset."""

    __tablename__ = "racks"

    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), primary_key=True)
    u_capacity: Mapped[int | None]  # None = no U numbering (mini rack / shelf)
    inner_w_m: Mapped[float | None] = mapped_column(M)
    inner_d_m: Mapped[float | None] = mapped_column(M)
    title: Mapped[str | None] = mapped_column(String(80))  # two-line label above the rack
    subtitle: Mapped[str | None] = mapped_column(String(80))


class AssetPlacement(Base):
    """Where an asset is right now. No row == unplaced (version 0)."""

    __tablename__ = "asset_placements"

    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), primary_key=True)
    mode: Mapped[str] = mapped_column(String(16))
    floor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("floors.id"), index=True)
    room_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("rooms.id", ondelete="SET NULL"))
    x_m: Mapped[float | None] = mapped_column(M)
    y_m: Mapped[float | None] = mapped_column(M)
    z_m: Mapped[float | None] = mapped_column(M)
    rotation_deg: Mapped[float | None] = mapped_column(Numeric(6, 2, asdecimal=False))
    mount: Mapped[str | None] = mapped_column(String(16))
    container_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("assets.id"), index=True)
    u_start: Mapped[int | None]
    u_height: Mapped[int | None]
    local_x_m: Mapped[float | None] = mapped_column(M)
    local_y_m: Mapped[float | None] = mapped_column(M)
    local_z_m: Mapped[float | None] = mapped_column(M)
    version: Mapped[int] = mapped_column(server_default="1")
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())

    __table_args__ = (CheckConstraint(f"mode IN {PLACEMENT_MODES}", name="ck_placement_mode"),)
    __mapper_args__ = {"version_id_col": version}
