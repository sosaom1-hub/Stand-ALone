"""Cables between devices: a port on one device to a port (or the only socket) on another."""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

MEDIA = ("utp", "fiber", "other")


class NetworkLink(Base):
    """One cable. Removing it sets `removed_at`; a port holds one live cable, whichever end it is on
    (the partial indexes catch the same end twice; the service checks across ends)."""

    __tablename__ = "network_links"
    __table_args__ = (
        CheckConstraint("medium IN ('utp', 'fiber', 'other')", name="ck_network_links_medium"),
        CheckConstraint("a_asset_id <> b_asset_id", name="ck_network_links_two_ends"),
        Index("ix_network_links_a", "a_asset_id"),
        Index("ix_network_links_b", "b_asset_id"),
        Index(
            "uq_network_links_a_port",
            "a_asset_id",
            "a_port",
            unique=True,
            postgresql_where=text("removed_at IS NULL"),
        ),
        Index(
            "uq_network_links_b_port",
            "b_asset_id",
            "b_port",
            unique=True,
            postgresql_where=text("removed_at IS NULL AND b_port IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    a_asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"))
    a_port: Mapped[str] = mapped_column(String(32))
    b_asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"))
    b_port: Mapped[str | None] = mapped_column(String(32))
    medium: Mapped[str] = mapped_column(String(8), default="utp", server_default="utp")
    vlan: Mapped[str | None] = mapped_column(String(64))
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    removed_at: Mapped[datetime | None]
    removed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    version: Mapped[int] = mapped_column(server_default="1")

    __mapper_args__ = {"version_id_col": version}
