import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class StatusOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    asset_id: uuid.UUID
    status: str  # ok | warn | down | nodata | maintenance
    since: datetime | None
    last_check_at: datetime | None
    reason: str


class HealthOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    alive: bool
    beat_at: datetime | None
    started_at: datetime | None
    checks: int
    host: str | None


class StatusListOut(BaseModel):
    assets: list[StatusOut]
    monitor: HealthOut


class PointOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    hour: datetime
    samples: int
    ok_samples: int
    avg_latency_ms: float | None


class MetricsOut(BaseModel):
    hours: int
    samples: int
    ok_samples: int
    uptime_pct: float | None  # None = no results in the range
    points: list[PointOut]
