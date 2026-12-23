"""Company sites: head office, branches, warehouses, project sites.

Head office is site #1 with a fixed id, so every building and device that does not name a site belongs
to it (column default) and every existing page keeps working while there is only one site.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Numeric, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models.encrypted import EncryptedText

KINDS = ("hq", "construction", "branch", "warehouse", "other")
STATUSES = ("active", "closed")
HQ_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
# what migration 0039 writes, and what the test reset puts back (HQ coordinates = the 3D sun's, sky.ts)
HQ_INSERT = (
    "INSERT INTO sites (id, code, name, kind, province_code, lat, lon, status) "
    "VALUES ('00000000-0000-0000-0000-000000000001', 'HQ', 'Head office', 'hq', NULL, NULL, NULL, 'active')"
)
DEG = Numeric(8, 5, asdecimal=False)


class Site(Base):
    __tablename__ = "sites"
    __table_args__ = (
        CheckConstraint(f"kind IN {KINDS}", name="ck_sites_kind"),
        CheckConstraint(f"status IN {STATUSES}", name="ck_sites_status"),
        CheckConstraint("(status = 'closed') = (closed_on IS NOT NULL)", name="ck_sites_closed_on"),
        CheckConstraint("lat IS NULL OR lat BETWEEN -90 AND 90", name="ck_sites_lat"),
        CheckConstraint("lon IS NULL OR lon BETWEEN -180 AND 180", name="ck_sites_lon"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(16), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(16), default="construction", server_default="construction")
    province_code: Mapped[str | None] = mapped_column(String(2))  # 2-digit province code (มหาดไทย)
    address: Mapped[str] = mapped_column(Text, default="", server_default="")
    lat: Mapped[float | None] = mapped_column(DEG)
    lon: Mapped[float | None] = mapped_column(DEG)
    contact_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    contact_phone: Mapped[str] = mapped_column(EncryptedText, default="", server_default="")
    contact_hours: Mapped[str] = mapped_column(String(200), default="", server_default="")
    contact_email: Mapped[str] = mapped_column(EncryptedText, default="", server_default="")
    status: Mapped[str] = mapped_column(String(8), default="active", server_default="active")
    # this site's alert mail goes here; empty = the global recipients
    notify_recipients: Mapped[list[str]] = mapped_column(
        ARRAY(String(254)), default=list, server_default="{}"
    )
    opened_on: Mapped[date | None]
    closed_on: Mapped[date | None]
    close_reason: Mapped[str] = mapped_column(String(500), default="", server_default="")
    notes: Mapped[str] = mapped_column(Text, default="", server_default="")
    sort: Mapped[int] = mapped_column(default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    version: Mapped[int] = mapped_column(server_default="1")

    __mapper_args__ = {"version_id_col": version}


class SiteTransfer(Base):
    """A transfer slip TR-2569-0001: devices moved to another site, many per slip."""

    __tablename__ = "site_transfers"
    __table_args__ = (CheckConstraint("from_site_id <> to_site_id", name="ck_site_transfers_sites"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    from_site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    to_site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    transfer_on: Mapped[date]
    reason: Mapped[str] = mapped_column(String(500), default="", server_default="")
    sender: Mapped[str] = mapped_column(String(200), default="", server_default="")
    receiver: Mapped[str] = mapped_column(String(200), default="", server_default="")
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    cancelled_at: Mapped[datetime | None]


class SiteTransferItem(Base):
    __tablename__ = "site_transfer_items"

    transfer_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("site_transfers.id", ondelete="CASCADE"), primary_key=True
    )
    asset_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assets.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    from_floor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("floors.id", ondelete="SET NULL"))
    from_label: Mapped[str] = mapped_column(
        String(200), default="", server_default=""
    )  # the old floor/room, as text


class SiteTransferCounter(Base):
    """The last slip number per Buddhist year (same scheme as form_doc_counters)."""

    __tablename__ = "site_transfer_counters"

    year_be: Mapped[int] = mapped_column(primary_key=True)
    last: Mapped[int] = mapped_column(server_default="0")
