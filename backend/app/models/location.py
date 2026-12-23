import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, Numeric, String, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models.site import HQ_ID

ROOM_KINDS = ("office", "electrical", "server", "meeting", "storage", "corridor", "other")
FIXTURE_KINDS = (
    "wall",
    "glass_wall",
    "partition",
    "door",
    "opening",
    "window",
    "desk",
    "cabinet",
    "label",
    "column",
    "decor",
)
M = Numeric(7, 3, asdecimal=False)
DEG = Numeric(6, 2, asdecimal=False)


class Building(Base):
    __tablename__ = "buildings"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(128))
    site_id: Mapped[uuid.UUID] = mapped_column(  # no site named = head office
        ForeignKey("sites.id", ondelete="RESTRICT"), default=HQ_ID, server_default=text(f"'{HQ_ID}'")
    )
    sort: Mapped[int] = mapped_column(server_default="0")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Floor(Base):
    __tablename__ = "floors"
    __table_args__ = (UniqueConstraint("building_id", "level", name="uq_floors_building_level"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    building_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("buildings.id", ondelete="CASCADE"))
    level: Mapped[int]
    name: Mapped[str] = mapped_column(String(64))
    width_m: Mapped[float] = mapped_column(M)
    depth_m: Mapped[float] = mapped_column(M)
    height_m: Mapped[float] = mapped_column(M, default=2.7, server_default="2.7")
    sort: Mapped[int] = mapped_column(server_default="0")
    version: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    __mapper_args__ = {"version_id_col": version}


class Room(Base):
    __tablename__ = "rooms"
    __table_args__ = (
        CheckConstraint(f"kind IN {ROOM_KINDS}", name="ck_rooms_kind"),
        CheckConstraint("(label_x_m IS NULL) = (label_y_m IS NULL)", name="ck_rooms_label_pos"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    floor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("floors.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(128))
    kind: Mapped[str] = mapped_column(String(16))
    polygon: Mapped[list[list[float]]] = mapped_column(JSONB)  # [[x, y], ...] metres
    color: Mapped[str | None] = mapped_column(String(16))
    label_th: Mapped[str | None] = mapped_column(String(128))
    label_en: Mapped[str | None] = mapped_column(String(128))
    # where the name label sits when placed by hand; both NULL = placed automatically
    label_x_m: Mapped[float | None] = mapped_column(M)
    label_y_m: Mapped[float | None] = mapped_column(M)
    version: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    __mapper_args__ = {"version_id_col": version}


class Fixture(Base):
    """Non-asset objects on a floor: walls, doors, desks, labels... Position is the object's centre."""

    __tablename__ = "fixtures"
    __table_args__ = (CheckConstraint(f"kind IN {FIXTURE_KINDS}", name="ck_fixtures_kind"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    floor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("floors.id", ondelete="CASCADE"), index=True)
    room_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("rooms.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(16))
    x_m: Mapped[float] = mapped_column(M)
    y_m: Mapped[float] = mapped_column(M)
    z_m: Mapped[float] = mapped_column(M, default=0, server_default="0")
    w_m: Mapped[float] = mapped_column(M)
    d_m: Mapped[float] = mapped_column(M)
    h_m: Mapped[float] = mapped_column(M)
    rotation_deg: Mapped[float] = mapped_column(DEG, default=0, server_default="0")
    props: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    version: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    __mapper_args__ = {"version_id_col": version}
