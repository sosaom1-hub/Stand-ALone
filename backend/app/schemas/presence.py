import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel

View = Literal[
    "dashboard",
    "floor",
    "users",
    "import",
    "reports",
    "history",
    "database",
    "software",
    "forms",
    "sites",
    "people",
]


class PresenceIn(BaseModel):
    view: View
    floor_id: uuid.UUID | None = None


class PresenceOut(BaseModel):
    """One person online. Deliberately no IP or user agent."""

    user_id: uuid.UUID
    display_name: str
    role: str
    state: Literal["active", "idle"]
    view: str | None
    floor_id: uuid.UUID | None
    floor_name: str | None
    last_seen_at: datetime
