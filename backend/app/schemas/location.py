import re
import uuid
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from app.schemas.placement import PlacedAsset
from app.schemas.plan_image import PlanImageOut

RoomKind = Literal["office", "electrical", "server", "meeting", "storage", "corridor", "other"]
FixtureKind = Literal[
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
]
MODEL_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def check_props(v: dict[str, Any]) -> dict[str, Any]:
    """props of any fixture: small, and a catalog model id / colour when given."""
    if len(str(v)) > 4000:
        raise ValueError("props ใหญ่เกินไป")
    if "model" in v and not (isinstance(v["model"], str) and MODEL_ID.match(v["model"])):
        raise ValueError("props.model ต้องเป็นรหัสโมเดลในแคตตาล็อก")
    if "color" in v and not (isinstance(v["color"], str) and HEX.match(v["color"])):
        raise ValueError("props.color ต้องเป็นสีแบบ #rrggbb")
    return v


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
Coord = Annotated[float, Field(allow_inf_nan=False)]
Size = Annotated[float, Field(gt=0, le=100, allow_inf_nan=False)]
FloorSize = Annotated[float, Field(ge=1, le=500, allow_inf_nan=False)]
Point = tuple[Coord, Coord]


def polygon_area(pts: list[Point]) -> float:
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1], strict=True))) / 2


class _Polygon(BaseModel):
    @field_validator("polygon", check_fields=False)
    @classmethod
    def _poly(cls, v: list[Point] | None) -> list[Point] | None:
        if v is None:
            return v
        if polygon_area(v) < 0.01:
            raise ValueError("รูปห้องต้องมีพื้นที่ (จุดต้องไม่อยู่บนเส้นเดียวกัน)")
        return v


class _Rotation(BaseModel):
    @field_validator("rotation_deg", check_fields=False)
    @classmethod
    def _rot(cls, v: float | None) -> float | None:
        return None if v is None else round(v % 360, 2)  # 450 -> 90, -90 -> 270


# ---- floors ----


class FloorCreate(BaseModel):
    building_id: uuid.UUID
    level: Annotated[int, Field(ge=-5, le=200)]
    name: Name
    width_m: FloorSize
    depth_m: FloorSize
    height_m: Annotated[float, Field(ge=2, le=20)] = 2.7


class FloorUpdate(BaseModel):
    version: int
    name: Name | None = None
    width_m: FloorSize | None = None
    depth_m: FloorSize | None = None
    height_m: Annotated[float, Field(ge=2, le=20)] | None = None


class FloorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    building_id: uuid.UUID
    level: int
    name: str
    width_m: float
    depth_m: float
    height_m: float
    version: int


Code = StringConstraints(strip_whitespace=True, min_length=1, max_length=32, pattern=r"^\S+$")


class BuildingCreate(BaseModel):
    code: Annotated[str, Code]
    name: Name
    site_id: uuid.UUID | None = None  # none = head office


class BuildingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    name: str
    site_id: uuid.UUID
    floors: list[FloorOut]


# ---- rooms ----


class RoomCreate(_Polygon):
    floor_id: uuid.UUID
    name: Name
    kind: RoomKind
    polygon: Annotated[list[Point], Field(min_length=3, max_length=200)]
    color: Color | None = None
    label_th: Name | None = None
    label_en: Name | None = None


class RoomUpdate(_Polygon):
    version: int
    name: Name | None = None
    kind: RoomKind | None = None
    polygon: Annotated[list[Point], Field(min_length=3, max_length=200)] | None = None
    color: Color | None = None
    label_th: Name | None = None
    label_en: Name | None = None
    # where the name label sits; both null = automatic again
    label_x_m: Coord | None = None
    label_y_m: Coord | None = None

    @model_validator(mode="after")
    def _label_pair(self) -> "RoomUpdate":
        sent = {"label_x_m", "label_y_m"} & self.model_fields_set
        if sent and (len(sent) == 1 or (self.label_x_m is None) != (self.label_y_m is None)):
            raise ValueError("ตำแหน่งป้ายต้องส่ง label_x_m และ label_y_m คู่กัน (null ทั้งคู่ = อัตโนมัติ)")
        return self


class RoomOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    floor_id: uuid.UUID
    name: str
    kind: str
    polygon: list[list[float]]
    color: str | None
    label_th: str | None
    label_en: str | None
    label_x_m: float | None
    label_y_m: float | None
    version: int


# ---- fixtures ----


class FixtureCreate(_Rotation):
    floor_id: uuid.UUID
    room_id: uuid.UUID | None = None
    kind: FixtureKind
    x_m: Coord
    y_m: Coord
    z_m: Annotated[float, Field(ge=0, le=20)] = 0
    w_m: Size
    d_m: Size
    h_m: Size
    rotation_deg: Coord = 0
    props: dict[str, Any] = {}

    @field_validator("props")
    @classmethod
    def _props(cls, v: dict[str, Any]) -> dict[str, Any]:
        return check_props(v)

    @model_validator(mode="after")
    def _decor_has_model(self) -> "FixtureCreate":
        if self.kind == "decor" and "model" not in self.props:
            raise ValueError("ของแต่งต้องระบุโมเดล (props.model)")
        return self


class FixtureUpdate(_Rotation):
    version: int
    room_id: uuid.UUID | None = None
    kind: FixtureKind | None = None
    x_m: Coord | None = None
    y_m: Coord | None = None
    z_m: Annotated[float, Field(ge=0, le=20)] | None = None
    w_m: Size | None = None
    d_m: Size | None = None
    h_m: Size | None = None
    rotation_deg: Coord | None = None
    props: dict[str, Any] | None = None

    @field_validator("props")
    @classmethod
    def _props(cls, v: dict[str, Any] | None) -> dict[str, Any] | None:
        return None if v is None else check_props(v)


class FixtureOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    floor_id: uuid.UUID
    room_id: uuid.UUID | None
    kind: str
    x_m: float
    y_m: float
    z_m: float
    w_m: float
    d_m: float
    h_m: float
    rotation_deg: float
    props: dict[str, Any]
    version: int


class RackLabel(BaseModel):
    title: str | None
    subtitle: str | None


class FloorDetail(BaseModel):
    floor: FloorOut
    rooms: list[RoomOut]
    fixtures: list[FixtureOut]
    assets: list[PlacedAsset] = []  # on this floor, including the contents of racks on this floor
    racks: dict[str, int | None] = {}  # rack asset id -> U capacity (None = no U numbering)
    rack_labels: dict[str, RackLabel] = {}  # rack asset id -> two-line label (only racks that have one)
    plan_image: PlanImageOut | None = None  # active background plan


class VersionIn(BaseModel):
    version: int
