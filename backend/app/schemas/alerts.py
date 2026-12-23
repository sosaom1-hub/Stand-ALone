import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints, model_validator

from app.models import Alert, MaintenanceWindow

AlertState = Literal["open", "ack", "resolved"]
Severity = Literal["down", "warn", "info"]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]


class AlertOut(BaseModel):
    id: uuid.UUID
    asset_id: uuid.UUID
    asset_name: str
    severity: str
    title: str
    detail: str
    state: str
    opened_at: datetime
    acked_at: datetime | None
    acked_by_name: str | None
    resolved_at: datetime | None
    resolved_by_name: str | None  # None on a resolved alert = closed by itself
    note: str | None

    @classmethod
    def of(cls, a: Alert, asset_name: str, names: dict[uuid.UUID, str]) -> "AlertOut":
        return cls(
            id=a.id,
            asset_id=a.asset_id,
            asset_name=asset_name,
            severity=a.severity,
            title=a.title,
            detail=a.detail,
            state=a.state,
            opened_at=a.opened_at,
            acked_at=a.acked_at,
            acked_by_name=names.get(a.acked_by_id) if a.acked_by_id else None,
            resolved_at=a.resolved_at,
            resolved_by_name=names.get(a.resolved_by_id) if a.resolved_by_id else None,
            note=a.note,
        )


class AlertAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: Note | None = None


class WindowIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    asset_id: uuid.UUID | None = None
    floor_id: uuid.UUID | None = None
    starts_at: datetime
    ends_at: datetime
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)]

    @model_validator(mode="after")
    def _check(self) -> "WindowIn":
        if (self.asset_id is None) == (self.floor_id is None):
            raise ValueError("เลือกอุปกรณ์หรือชั้นอย่างใดอย่างหนึ่ง")
        if self.starts_at.tzinfo is None or self.ends_at.tzinfo is None:
            raise ValueError("เวลาต้องระบุเขตเวลา")
        if self.ends_at <= self.starts_at:
            raise ValueError("เวลาสิ้นสุดต้องหลังเวลาเริ่ม")
        return self


class WindowOut(BaseModel):
    id: uuid.UUID
    asset_id: uuid.UUID | None
    floor_id: uuid.UUID | None
    starts_at: datetime
    ends_at: datetime
    reason: str
    created_at: datetime
    created_by_name: str | None
    cancelled_at: datetime | None

    @classmethod
    def of(cls, w: MaintenanceWindow, names: dict[uuid.UUID, str]) -> "WindowOut":
        return cls(
            id=w.id,
            asset_id=w.asset_id,
            floor_id=w.floor_id,
            starts_at=w.starts_at,
            ends_at=w.ends_at,
            reason=w.reason,
            created_at=w.created_at,
            created_by_name=names.get(w.created_by_id) if w.created_by_id else None,
            cancelled_at=w.cancelled_at,
        )
