import ipaddress
import re
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StringConstraints,
    computed_field,
    field_validator,
    model_validator,
)

Lifecycle = Literal["in_use", "spare", "in_repair", "retired", "disposed"]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
_MAC = re.compile(r"^[0-9a-f]{2}([:\-.]?[0-9a-f]{2}){5}$")


def _blank_to_none(v: Any) -> Any:
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


class UserRef(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    username: str
    display_name: str


class AssetTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    code: str
    name_th: str
    name_en: str
    category: str
    icon: str
    color: str
    default_w_m: float
    default_d_m: float
    default_h_m: float
    rack_mountable: bool
    default_u_height: int | None
    is_container: bool
    monitorable: bool
    default_check: str | None
    is_active: bool
    sort: int


# the 3D look when a type has more than one: "mfp" = a floor-standing copier, "standard" = the type's own
# model even when the name sounds like a copier; null = guess from the name (devices from before this field)
Look = Literal["mfp", "standard"]


class _AssetFields(BaseModel):
    """Editable fields shared by create and update. Blank strings mean 'empty'."""

    asset_code: Annotated[str, StringConstraints(max_length=64)] | None = None
    vendor: Text | None = None
    model: Text | None = None
    serial_no: Annotated[str, StringConstraints(max_length=100)] | None = None
    service_tag: Annotated[str, StringConstraints(max_length=100)] | None = None
    hostname: Annotated[str, StringConstraints(max_length=253)] | None = None
    ip_address: str | None = None
    mac_address: str | None = None
    os_firmware: Text | None = None
    custodian: Text | None = None
    purchase_date: date | None = None
    warranty_end: date | None = None
    purchase_price: Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)] | None = None
    invoice_no: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] | None = None
    invoice_date: date | None = None
    notes: Annotated[str, StringConstraints(max_length=5000)] | None = None
    look: Look | None = None

    _blank = field_validator(
        "asset_code",
        "vendor",
        "model",
        "serial_no",
        "service_tag",
        "hostname",
        "ip_address",
        "mac_address",
        "os_firmware",
        "custodian",
        "invoice_no",
        "notes",
        mode="before",
    )(_blank_to_none)

    @field_validator("ip_address")
    @classmethod
    def _ip(cls, v: str | None) -> str | None:
        if v is None:
            return v
        try:
            return str(ipaddress.ip_address(v))
        except ValueError:
            raise ValueError("IP Address ไม่ถูกต้อง") from None

    @field_validator("mac_address")
    @classmethod
    def _mac(cls, v: str | None) -> str | None:
        if v is None:
            return v
        s = v.lower()
        if not _MAC.match(s):
            raise ValueError("MAC Address ไม่ถูกต้อง")
        hexes = re.sub(r"[^0-9a-f]", "", s)
        return ":".join(hexes[i : i + 2] for i in range(0, 12, 2))

    @model_validator(mode="after")
    def _dates(self) -> "_AssetFields":
        if self.purchase_date and self.warranty_end and self.warranty_end < self.purchase_date:
            raise ValueError("วันหมดประกันต้องไม่ก่อนวันที่ซื้อ")
        return self


class AssetCreate(_AssetFields):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    type_code: str
    lifecycle: Lifecycle = "in_use"
    is_asset: StrictBool = True
    u_capacity: Annotated[int, Field(ge=1, le=60)] | None = None  # only used for rack / container types
    start_floor_id: uuid.UUID | None = None  # not placed yet: waits on this floor
    site_id: uuid.UUID | None = None  # empty = head office


class AssetUpdate(_AssetFields):
    version: int
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    type_code: str | None = None
    lifecycle: Lifecycle | None = None
    is_asset: StrictBool | None = None


class AssetDelete(BaseModel):
    version: int
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)]


class AssetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    asset_code: str | None
    name: str
    type_code: str
    vendor: str | None
    model: str | None
    serial_no: str | None
    service_tag: str | None
    hostname: str | None
    ip_address: str | None
    mac_address: str | None
    os_firmware: str | None
    custodian: str | None
    purchase_date: date | None
    warranty_end: date | None
    purchase_price: Decimal | None
    invoice_no: str | None
    invoice_date: date | None
    lifecycle: str
    is_asset: bool
    site_id: uuid.UUID
    notes: str | None
    look: str | None = None
    deleted_at: datetime | None
    delete_reason: str | None
    version: int
    created_at: datetime
    updated_at: datetime
    created_by: UserRef | None
    updated_by: UserRef | None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def created_by_name(self) -> str | None:
        return self.created_by.display_name if self.created_by else None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def updated_by_name(self) -> str | None:
        return self.updated_by.display_name if self.updated_by else None

    @field_validator("ip_address", "mac_address", mode="before")
    @classmethod
    def _str(cls, v: Any) -> Any:
        return None if v is None else str(v)


Status = Literal["ok", "warn", "down", "nodata", "maintenance"]
SORTABLE = (
    "name",
    "asset_code",
    "type_code",
    "vendor",
    "model",
    "serial_no",
    "ip_address",
    "custodian",
    "lifecycle",
    "is_asset",
    "warranty_end",
    "purchase_date",
    "invoice_no",
    "invoice_date",
    "purchase_price",
    "created_at",
    "updated_at",
    "floor",
    "status",
)


class AssetRow(AssetOut):
    """One row of the all-assets table: the asset plus where it is and how it is."""

    department_id: uuid.UUID | None = None
    department_name: str | None = None
    floor_id: uuid.UUID | None = None
    floor_name: str | None = None
    room_id: uuid.UUID | None = None
    room_name: str | None = None
    start_floor: int | None = None  # imported, waiting to be placed on this floor level
    status: Status | None = None  # None = not monitored
    comment_count: int = 0


class DepartmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    name: str
    kind: str
    parent_id: uuid.UUID | None
    sort: int
    version: int


class AssetPage(BaseModel):
    items: list[AssetRow]
    total: int
    page: int
    page_size: int


class BulkItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: uuid.UUID
    version: int


class BulkSet(BaseModel):
    """The fields that can change on many rows at once. `department_id: null` clears it."""

    model_config = ConfigDict(extra="forbid")
    is_asset: StrictBool | None = None
    lifecycle: Lifecycle | None = None
    department_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _something(self) -> "BulkSet":
        if not self.model_fields_set:
            raise ValueError("ต้องเลือกอย่างน้อย 1 ค่าที่จะเปลี่ยน")
        for k in ("is_asset", "lifecycle"):
            if k in self.model_fields_set and getattr(self, k) is None:
                raise ValueError(f"{k} ต้องมีค่า")
        return self


BULK_MAX = 200


class AssetBulk(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    items: Annotated[list[BulkItem], Field(min_length=1, max_length=BULK_MAX)]
    fields: BulkSet = Field(alias="set")

    @field_validator("items")
    @classmethod
    def _unique(cls, v: list[BulkItem]) -> list[BulkItem]:
        if len({i.id for i in v}) != len(v):
            raise ValueError("มีรายการซ้ำ")
        return v


class AssetBulkOut(BaseModel):
    items: list[AssetOut]


class AssetEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    at: datetime
    kind: str
    before: dict[str, Any] | None
    after: dict[str, Any] | None
    reason: str | None
    user: UserRef | None


CommentBody = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class CommentIn(BaseModel):
    body: CommentBody


class CommentOut(BaseModel):
    """A comment; once deleted its text is withheld (`body` is null) but the entry stays in place."""

    id: uuid.UUID
    asset_id: uuid.UUID
    author: UserRef
    body: str | None
    created_at: datetime
    edited_at: datetime | None
    deleted_at: datetime | None
    deleted_by_name: str | None
