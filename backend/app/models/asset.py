import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, Numeric, String, Text, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import INET, JSONB, MACADDR
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base
from app.models.site import HQ_ID
from app.models.user import User

LIFECYCLES = ("in_use", "spare", "in_repair", "retired", "disposed")
EVENT_KINDS = (
    "created",
    "updated",
    "moved",
    "deleted",
    "restored",
    "lifecycle_changed",
    "imported",
    "asset_flag_changed",
    "reverted",
    "site_transferred",  # moved to another site on a transfer slip
)
Meters = Numeric(6, 3, asdecimal=False)


class AssetType(Base):
    __tablename__ = "asset_types"

    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    name_th: Mapped[str] = mapped_column(String(64))
    name_en: Mapped[str] = mapped_column(String(64))
    category: Mapped[str] = mapped_column(String(16), server_default="other")  # the type filter's groups
    icon: Mapped[str] = mapped_column(String(16))
    color: Mapped[str] = mapped_column(String(16))
    default_w_m: Mapped[float] = mapped_column(Meters)
    default_d_m: Mapped[float] = mapped_column(Meters)
    default_h_m: Mapped[float] = mapped_column(Meters)
    rack_mountable: Mapped[bool] = mapped_column(server_default="false")
    default_u_height: Mapped[int | None]
    is_container: Mapped[bool] = mapped_column(server_default="false")
    monitorable: Mapped[bool] = mapped_column(server_default="false")
    default_check: Mapped[str | None] = mapped_column(String(32))
    is_active: Mapped[bool] = mapped_column(server_default="true")
    sort: Mapped[int] = mapped_column(server_default="0")


DEPT_KINDS = ("line", "division", "department")


class Department(Base):
    """A line (สาย), a division (ฝ่าย) under one, a department (แผนก) under a division
    ; a code once per kind."""

    __tablename__ = "departments"
    __table_args__ = (
        CheckConstraint(f"kind IN {DEPT_KINDS}", name="ck_departments_kind"),
        UniqueConstraint("kind", "code", name="uq_departments_kind_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(128))
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id"), index=True)
    kind: Mapped[str] = mapped_column(String(16), default="department", server_default="department")
    sort: Mapped[int] = mapped_column(default=0, server_default="0")
    version: Mapped[int] = mapped_column(server_default="1")

    __mapper_args__ = {"version_id_col": version}


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (
        CheckConstraint(f"lifecycle IN {LIFECYCLES}", name="ck_assets_lifecycle"),
        CheckConstraint("purchase_price IS NULL OR purchase_price >= 0", name="ck_assets_price"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    asset_code: Mapped[str | None] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    type_code: Mapped[str] = mapped_column(ForeignKey("asset_types.code"), index=True)
    vendor: Mapped[str | None] = mapped_column(String(100))
    model: Mapped[str | None] = mapped_column(String(200))
    serial_no: Mapped[str | None] = mapped_column(String(100))
    service_tag: Mapped[str | None] = mapped_column(String(100))
    hostname: Mapped[str | None] = mapped_column(String(253))
    ip_address: Mapped[Any] = mapped_column(INET)
    mac_address: Mapped[str | None] = mapped_column(MACADDR)
    os_firmware: Mapped[str | None] = mapped_column(String(200))
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id"))
    custodian: Mapped[str | None] = mapped_column(String(200))
    purchase_date: Mapped[date | None]
    warranty_end: Mapped[date | None]
    purchase_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    invoice_no: Mapped[str | None] = mapped_column(String(100))  # อ้างอิงใบกำกับภาษี
    invoice_date: Mapped[date | None]  # วันที่ใบกำกับภาษี
    lifecycle: Mapped[str] = mapped_column(String(16), default="in_use", server_default="in_use")
    is_asset: Mapped[bool] = mapped_column(default=True, server_default="true")  # เป็น / ไม่เป็นทรัพย์สิน
    # the site the device is at; changes only through a transfer (ST.4) once it exists
    site_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sites.id", ondelete="RESTRICT"),
        default=HQ_ID,
        server_default=text(f"'{HQ_ID}'"),
        index=True,
    )
    notes: Mapped[str | None] = mapped_column(Text)
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    deleted_at: Mapped[datetime | None]
    deleted_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    delete_reason: Mapped[str | None] = mapped_column(String(500))
    version: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))

    type: Mapped[AssetType] = relationship(lazy="joined")

    @property
    def look(self) -> str | None:
        """The 3D look when a type has more than one (printer: "mfp" = floor-standing copier), in `extra`."""
        v = (self.extra or {}).get("look")
        return v if isinstance(v, str) else None

    @look.setter
    def look(self, v: str | None) -> None:
        rest = {k: x for k, x in (self.extra or {}).items() if k != "look"}
        self.extra = rest if v is None else {**rest, "look": v}  # a new dict, so the JSONB change is saved

    created_by: Mapped[User | None] = relationship(foreign_keys=[created_by_id], lazy="joined")
    updated_by: Mapped[User | None] = relationship(foreign_keys=[updated_by_id], lazy="joined")

    # SQLAlchemy adds "AND version = :old" to every UPDATE and raises StaleDataError on a lost race.
    __mapper_args__ = {"version_id_col": version}


class AssetEvent(Base):
    __tablename__ = "asset_events"
    __table_args__ = (CheckConstraint(f"kind IN {EVENT_KINDS}", name="ck_asset_events_kind"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    at: Mapped[datetime] = mapped_column(server_default=func.now())
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(32))
    before: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    after: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    reason: Mapped[str | None] = mapped_column(String(500))

    user: Mapped[User | None] = relationship(lazy="joined")


class AssetComment(Base):
    """Plain-text notes people leave on an asset. Deleting only hides the text."""

    __tablename__ = "asset_comments"
    __table_args__ = (CheckConstraint("length(body) BETWEEN 1 AND 2000", name="ck_asset_comments_body"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"))
    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    edited_at: Mapped[datetime | None]
    deleted_at: Mapped[datetime | None]
    deleted_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))

    author: Mapped[User] = relationship(foreign_keys=[author_id], lazy="joined")
    deleted_by: Mapped[User | None] = relationship(foreign_keys=[deleted_by_id], lazy="joined")
