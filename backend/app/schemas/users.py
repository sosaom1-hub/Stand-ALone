import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, Field, StringConstraints

Role = Literal["admin", "it_system", "it_support", "it_operator"]
Username = Annotated[
    str,
    BeforeValidator(lambda v: v.strip().lower() if isinstance(v, str) else v),  # before the pattern check
    StringConstraints(pattern=r"^[a-z0-9._-]{2,64}$"),
]
DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
Email = Annotated[str, StringConstraints(strip_whitespace=True, max_length=254, pattern=r"^[^@\s]+@[^@\s]+$")]


class UserAdminOut(BaseModel):
    """A user as the Admin page sees it."""

    id: uuid.UUID
    username: str
    display_name: str
    email: str | None
    role: str
    is_active: bool
    must_change_password: bool
    locked: bool
    last_login_at: datetime | None
    last_seen_at: datetime | None  # newest session activity
    presence: Literal["active", "idle"] | None  # < 5 min / 5–30 min / not online
    created_at: datetime
    site_ids: list[uuid.UUID] = []  # empty = every site
    mfa_enabled: bool = False  # 2FA set up
    auth_source: str = "local"
    backup_codes_left: int = 0


class UserCreate(BaseModel):
    username: Username
    display_name: DisplayName
    email: Email | None = None
    role: Role


class UserUpdate(BaseModel):
    display_name: DisplayName | None = None
    email: Email | None = None
    role: Role | None = None
    is_active: bool | None = None
    auth_source: Literal["local", "ad"] | None = None  # ad = the company's Microsoft account
    site_ids: Annotated[list[uuid.UUID], Field(max_length=100)] | None = None  # [] = every site


class UserCreated(BaseModel):
    user: UserAdminOut
    temporary_password: str = Field(description="shown once; the person must change it at first login")


class PasswordReset(BaseModel):
    temporary_password: str
