import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    username: str
    display_name: str
    email: str | None
    role: str  # admin | it_system | it_support | it_operator
    is_active: bool
    must_change_password: bool
    last_login_at: datetime | None


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class SessionOut(BaseModel):
    user: UserOut
    csrf_token: str
    permissions: list[str]  # what this user may do; the UI hides what isn't allowed
    site_ids: list[uuid.UUID] = []  # the sites this user is kept to; empty = every site


class MfaStep(BaseModel):
    """The password was right; a second step is needed before any session exists."""

    status: Literal["mfa_required", "mfa_setup_required"]
    challenge: str
    expires_in: int


class MfaCodeIn(BaseModel):
    challenge: str = Field(min_length=1, max_length=128)
    code: str | None = Field(default=None, max_length=16)
    backup_code: str | None = Field(default=None, max_length=16)
    remember_device: bool = False


class MfaChallengeIn(BaseModel):
    challenge: str = Field(min_length=1, max_length=128)


class MfaSetupOut(BaseModel):
    secret_b32: str
    otpauth_uri: str
    qr_svg: str


class MfaConfirmOut(BaseModel):
    backup_codes: list[str]  # shown once
    session: SessionOut


class MfaStatusOut(BaseModel):
    enabled_at: datetime | None
    backup_codes_left: int
    trusted_devices: int


class MfaProofIn(BaseModel):
    """Proof of holding the phone (or a backup code) before changing one's own 2FA."""

    code: str | None = Field(default=None, max_length=16)
    backup_code: str | None = Field(default=None, max_length=16)


class MfaBackupCodesOut(BaseModel):
    backup_codes: list[str]  # shown once


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)
