import uuid
from typing import Annotated

from pydantic import BaseModel, Field

PlanCoord = Annotated[float, Field(ge=-500, le=500, allow_inf_nan=False)]
PlanSize = Annotated[float, Field(gt=0, le=1000, allow_inf_nan=False)]
Opacity = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class PlanImageOut(BaseModel):
    id: uuid.UUID
    floor_id: uuid.UUID
    url: str
    filename: str
    width_px: int | None
    height_px: int | None
    x_m: float
    y_m: float
    width_m: float
    depth_m: float
    opacity: float
    is_active: bool
    version: int


class PlanImageUpdate(BaseModel):
    version: int
    x_m: PlanCoord | None = None
    y_m: PlanCoord | None = None
    width_m: PlanSize | None = None
    depth_m: PlanSize | None = None
    opacity: Opacity | None = None
    is_active: bool | None = None
