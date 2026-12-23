import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.models.monitor import MIN_INTERVAL_S
from app.monitor.probes import valid_target

Kind = Literal["icmp", "tcp", "http"]


def _target(v: str) -> str:
    if not valid_target(v):
        raise ValueError("ต้องเป็น IP address หรือชื่อเครื่อง (hostname) เท่านั้น")
    return v


Target = Annotated[str, Field(min_length=1, max_length=253), AfterValidator(_target)]
Port = Annotated[int, Field(ge=1, le=65535)]
Path = Annotated[str, Field(max_length=512, pattern=r"^/[\x21-\x7e]*$")]
Interval = Annotated[int, Field(ge=MIN_INTERVAL_S, le=86_400)]
Timeout = Annotated[int, Field(ge=100, le=10_000)]
Threshold = Annotated[int, Field(ge=1, le=20)]
WarnMs = Annotated[int, Field(ge=1, le=60_000)]


class CheckCreate(BaseModel):
    kind: Kind | None = None  # default: the asset type's default_check
    target: Target | None = None  # default: the asset's IP address
    port: Port | None = None
    path: Path | None = None
    interval_s: Interval = 60
    timeout_ms: Timeout = 2000
    fail_threshold: Threshold = 3
    warn_latency_ms: WarnMs = 200
    enabled: bool = True


class CheckUpdate(BaseModel):
    version: int
    kind: Kind | None = None
    target: Target | None = None
    port: Port | None = None
    path: Path | None = None
    interval_s: Interval | None = None
    timeout_ms: Timeout | None = None
    fail_threshold: Threshold | None = None
    warn_latency_ms: WarnMs | None = None
    enabled: bool | None = None


class CheckOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    asset_id: uuid.UUID
    kind: str
    target: str
    port: int | None
    path: str | None
    interval_s: int
    timeout_ms: int
    fail_threshold: int
    warn_latency_ms: int
    enabled: bool
    version: int


class ResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    at: datetime
    ok: bool
    latency_ms: float | None
    detail: str
