"""Alerts by email (Phase 8), Teams and Discord — Admin's settings, a test, and
what was sent. `notify.manage` (Admin). Webhook addresses go in only: responses carry their last four
characters."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.config import get_settings
from app.db import get_db
from app.models import NotifyOutbox, NotifySettings, User
from app.services import notify as svc

router = APIRouter(prefix="/admin/notify", tags=["notify"])
DB = Annotated[Session, Depends(get_db)]
Admin = Annotated[User, Depends(require_perm("notify.manage"))]


class SettingsOut(BaseModel):
    enabled: bool
    sender: str
    recipients: list[str]
    min_severity: str
    on_resolve: bool
    teams_enabled: bool
    teams_url_hint: str | None
    discord_enabled: bool
    discord_url_hint: str | None
    version: int
    updated_at: datetime


class SmtpOut(BaseModel):
    configured: bool
    host: str
    user: str


class SiteRecipients(BaseModel):
    site_id: uuid.UUID
    name: str
    recipients: list[str]


class NotifyOut(BaseModel):
    settings: SettingsOut
    smtp: SmtpOut
    sites: list[SiteRecipients] = []  # open sites; empty recipients = the global ones


class SiteRecipientsIn(BaseModel):
    recipients: Annotated[list[Annotated[str, Field(max_length=254)]], Field(max_length=100)]


class SiteRecipientsOut(BaseModel):
    site_id: uuid.UUID
    recipients: list[str]


class SettingsIn(BaseModel):
    version: int
    enabled: bool
    sender: Annotated[str, Field(max_length=254)]
    recipients: Annotated[list[Annotated[str, Field(max_length=254)]], Field(max_length=100)]
    min_severity: str
    on_resolve: bool
    teams_enabled: bool | None = None
    teams_url: Annotated[str, Field(max_length=2000)] | None = None  # left out: kept · "": removed
    discord_enabled: bool | None = None
    discord_url: Annotated[str, Field(max_length=2000)] | None = None  # left out: kept · "": removed


class TestIn(BaseModel):
    channel: Literal["email", "teams", "discord"] = "email"


class MailOut(BaseModel):
    id: str
    event: str
    channel: str
    sender: str
    recipients: list[str]
    subject: str
    status: str
    attempts: int
    last_error: str
    created_at: datetime
    sent_at: datetime | None


def _out(s: NotifySettings) -> NotifyOut:
    c = get_settings()
    return NotifyOut(
        settings=SettingsOut.model_validate(s, from_attributes=True),
        smtp=SmtpOut(configured=bool(c.smtp_host), host=c.smtp_host, user=c.smtp_user),
    )


def _mail(m: NotifyOutbox) -> MailOut:
    return MailOut.model_validate({**{k: getattr(m, k) for k in MailOut.model_fields}, "id": str(m.id)})


@router.get("", response_model=NotifyOut)
def get_settings_(db: DB, _: Admin) -> NotifyOut:
    s = svc.current(db)
    db.commit()  # the default row, made on first look
    out = _out(s)
    out.sites = [SiteRecipients.model_validate(x) for x in svc.site_recipients(db)]
    return out


@router.put("/sites/{site_id}", response_model=SiteRecipientsOut)
def put_site_recipients(site_id: uuid.UUID, body: SiteRecipientsIn, db: DB, user: Admin) -> SiteRecipientsOut:
    site = svc.set_site_recipients(db, user, site_id, body.recipients)
    return SiteRecipientsOut(site_id=site.id, recipients=list(site.notify_recipients))


@router.put("", response_model=NotifyOut)
def put_settings(body: SettingsIn, db: DB, user: Admin) -> NotifyOut:
    return _out(svc.update(db, user, **body.model_dump()))


@router.post("/test", response_model=MailOut, status_code=202)
def send_test(db: DB, user: Admin, body: TestIn | None = None) -> MailOut:
    """A test mail (or Teams card, Discord message) to what is set now; the monitoring process sends it
    within seconds."""
    return _mail(svc.queue_test(db, user, (body or TestIn()).channel))


@router.get("/log", response_model=list[MailOut])
def mail_log(db: DB, _: Admin) -> list[MailOut]:
    return [_mail(m) for m in svc.log(db)]
