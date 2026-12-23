import uuid
from datetime import datetime
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field


class ImportJobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    filename: str
    sha256: str
    size_bytes: int
    status: str
    created_at: datetime
    committed_at: datetime | None
    result: dict[str, Any] | None
    summary: list[dict[str, Any]]  # per sheet, in priority order
    totals: dict[str, int]
    items: list[dict[str, Any]]
    conflicts: list[dict[str, Any]]
    issues: list[dict[str, Any]]

    @classmethod
    def of(cls, job: Any) -> "ImportJobOut":
        r = job.report or {}
        return cls(
            id=job.id,
            filename=job.filename,
            sha256=job.sha256,
            size_bytes=job.size_bytes,
            status=job.status,
            created_at=job.created_at,
            committed_at=job.committed_at,
            result=job.result,
            summary=r.get("summary", []),
            totals=r.get("totals", {}),
            items=r.get("items", []),
            conflicts=r.get("conflicts", []),
            issues=r.get("issues", []),
        )


class ImportCommit(BaseModel):
    """Keys of "ต้องตรวจ" items the person chose to bring in; the rest stay out."""

    include: Annotated[list[Annotated[str, Field(max_length=200)]], Field(max_length=5000)] = []
