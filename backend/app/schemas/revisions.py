import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel


class RevisionOut(BaseModel):
    id: int
    at: datetime
    user_id: uuid.UUID | None
    user_name: str | None
    request_id: str | None
    entity: str
    entity_id: uuid.UUID
    action: str
    before: dict[str, Any] | None
    after: dict[str, Any] | None
    reverts_id: int | None
    reverted_by: int | None
    changed: list[str]
    label: str
    revertible: bool


class RevisionPage(BaseModel):
    items: list[RevisionOut]
    total: int
    page: int
    page_size: int


class Reverted(BaseModel):
    revision_id: int


class Person(BaseModel):
    id: uuid.UUID
    display_name: str
