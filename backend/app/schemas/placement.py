import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

Coord = Annotated[float, Field(allow_inf_nan=False)]
Mount = Literal["floor", "desk", "wall", "ceiling"]


class _Base(BaseModel):
    version: Annotated[int, Field(ge=0)]  # 0 = asset has never been placed


class FloorPlacementIn(_Base):
    mode: Literal["floor"]
    floor_id: uuid.UUID
    x_m: Coord
    y_m: Coord
    z_m: Annotated[float, Field(ge=0, le=20)] = 0
    rotation_deg: Coord = 0
    mount: Mount | None = None
    room_id: uuid.UUID | None = None  # omitted -> detected from the point

    @field_validator("rotation_deg")
    @classmethod
    def _rot(cls, v: float) -> float:
        return round(v % 360, 2)


class RackPlacementIn(_Base):
    mode: Literal["rack_u"]
    container_id: uuid.UUID
    u_start: Annotated[int, Field(ge=1, le=60)]
    u_height: Annotated[int, Field(ge=1, le=20)] | None = None  # omitted -> type default


class ContainerPlacementIn(_Base):
    mode: Literal["container"]
    container_id: uuid.UUID
    local_x_m: Coord = 0
    local_y_m: Coord = 0
    local_z_m: Coord = 0


class UnplacedIn(_Base):
    mode: Literal["unplaced"]


PlacementIn = Annotated[
    FloorPlacementIn | RackPlacementIn | ContainerPlacementIn | UnplacedIn, Field(discriminator="mode")
]


class PlacementOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    asset_id: uuid.UUID
    mode: str
    floor_id: uuid.UUID | None = None
    room_id: uuid.UUID | None = None
    room_name: str | None = None
    x_m: float | None = None
    y_m: float | None = None
    z_m: float | None = None
    rotation_deg: float | None = None
    mount: str | None = None
    container_id: uuid.UUID | None = None
    u_start: int | None = None
    u_height: int | None = None
    local_x_m: float | None = None
    local_y_m: float | None = None
    local_z_m: float | None = None
    version: int = 0


class AssetBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    type_code: str
    asset_code: str | None
    vendor: str | None
    model: str | None
    lifecycle: str
    ip_address: str | None
    look: str | None = None  # the 3D look (CR.4)

    @field_validator("ip_address", mode="before")
    @classmethod
    def _ip(cls, v: object) -> object:
        return None if v is None else str(v)


class PlacedAsset(BaseModel):
    asset: AssetBrief
    placement: PlacementOut


class RackSlot(BaseModel):
    asset_id: uuid.UUID
    name: str
    type_code: str
    u_start: int
    u_height: int


class RackItem(BaseModel):
    asset_id: uuid.UUID
    name: str
    type_code: str


class RackOut(BaseModel):
    asset: AssetBrief
    u_capacity: int | None
    title: str | None = None  # two-line label above the rack
    subtitle: str | None = None
    used_u: int
    slots: list[RackSlot]  # top -> bottom
    free: list[tuple[int, int]]  # [lo, hi] ranges, top -> bottom
    contents: list[RackItem]  # items without a U (mode=container)


def _line(v: str | None) -> str | None:
    v = (v or "").strip()
    return v or None


class RackLabelIn(BaseModel):
    """the two-line label above a rack; empty = no line"""

    title: Annotated[str | None, Field(max_length=80)] = None
    subtitle: Annotated[str | None, Field(max_length=80)] = None

    @field_validator("title", "subtitle")
    @classmethod
    def _trim(cls, v: str | None) -> str | None:
        return _line(v)


class RackUpdate(BaseModel):
    u_capacity: Annotated[int, Field(ge=1, le=60)] | None


class RackSwap(BaseModel):
    a: uuid.UUID
    a_version: int
    b: uuid.UUID
    b_version: int
