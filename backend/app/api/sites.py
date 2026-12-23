"""Company sites. Read: `view` · add/edit/close: `site.manage` · reopen: `site.reopen`."""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy.orm import Session

from app.auth import site_scope
from app.auth.deps import require_perm
from app.auth.permissions import has_perm
from app.db import get_db
from app.models import Site, SiteTransfer, User
from app.services import dashboard
from app.services import site_transfers as tr
from app.services import sites as svc

router = APIRouter(tags=["sites"])
DB = Annotated[Session, Depends(get_db)]
Viewer = Annotated[User, Depends(require_perm("view"))]
Manager = Annotated[User, Depends(require_perm("site.manage"))]
Reopener = Annotated[User, Depends(require_perm("site.reopen"))]

Kind = Literal["construction", "branch", "warehouse", "other"]  # "hq" is head office only
Code = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[A-Za-z0-9-]{1,16}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Province = Annotated[str, Field(pattern=r"^\d{2}$")]
Lat = Annotated[float, Field(ge=-90, le=90)]
Lon = Annotated[float, Field(ge=-180, le=180)]
Line = Annotated[str, Field(max_length=200)]
Phone = Annotated[str, Field(max_length=40)]
Text = Annotated[str, Field(max_length=2000)]


class SiteIn(BaseModel):
    code: Code
    name: Name
    kind: Kind = "construction"
    province_code: Province | None = None
    address: Text = ""
    lat: Lat | None = None
    lon: Lon | None = None
    contact_name: Line = ""
    contact_phone: Phone = ""
    opened_on: date | None = None
    notes: Text = ""
    sort: Annotated[int, Field(ge=0, le=10_000)] = 0


class SitePatch(BaseModel):
    version: int
    code: Code | None = None
    name: Name | None = None
    kind: Kind | Literal["hq"] | None = None  # "hq" passes only for head office itself (service)
    province_code: Province | None = None
    address: Text | None = None
    lat: Lat | None = None
    lon: Lon | None = None
    contact_name: Line | None = None
    contact_phone: Phone | None = None
    opened_on: date | None = None
    notes: Text | None = None
    sort: Annotated[int, Field(ge=0, le=10_000)] | None = None


class CloseIn(BaseModel):
    version: int
    closed_on: date
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)]
    transfer_to_site_id: uuid.UUID | None = None  # move every device left there first, on one slip (ST.4)


class VersionIn(BaseModel):
    version: int


class SiteOut(BaseModel):
    id: uuid.UUID
    version: int
    code: str
    name: str
    kind: str
    province_code: str | None
    address: str
    lat: float | None
    lon: float | None
    contact_name: str
    contact_phone: str | None  # IT Support and up only, like an employee's phone (PDPA)
    status: str
    opened_on: date | None
    closed_on: date | None
    close_reason: str
    notes: str
    sort: int
    created_at: datetime
    devices: int = 0
    assets: int = 0  # of `devices`, those registered as company assets
    down: int = 0  # of `devices`, showing ขัดข้อง now (monitoring, the home page's rule)
    warn: int = 0  # showing เฝ้าระวัง
    in_scope: bool = True  # UX.57 / False = outside the user's sites, so every count above stays 0


def _out(
    x: Site, n: tuple[int, int] = (0, 0), st: dict[str, int] | None = None, private: bool = False
) -> SiteOut:
    return SiteOut.model_validate(
        {
            **{k: getattr(x, k) for k in SiteOut.model_fields if hasattr(x, k)},
            "contact_phone": x.contact_phone if private else None,
            "devices": n[0],
            "assets": n[1],
            **(st or {}),
        }
    )


def _private(user: User) -> bool:
    """Contact phone and email are personal data: shown to IT Support and up (`asset.edit`)."""
    return has_perm(user.role, "asset.edit")


def _one(db: Session, x: Site, user: User) -> SiteOut:
    if not site_scope.allows(user, x.id):
        return _hidden(x, _private(user))
    return _out(x, svc.counts(db).get(x.id, (0, 0)), dashboard.by_site(db).get(x.id), _private(user))


def _hidden(x: Site, private: bool) -> SiteOut:
    """UX.57: a site outside the user's scope is listed by name only, without its device counts."""
    return _out(x, private=private).model_copy(update={"in_scope": False})


@router.get("/sites", response_model=list[SiteOut])
def list_sites(
    db: DB,
    user: Viewer,
    status: Literal["active", "closed"] | None = None,
    kind: Kind | Literal["hq"] | None = None,
) -> list[SiteOut]:
    n, st = svc.counts(db), dashboard.by_site(db)
    private = _private(user)
    return [
        _out(x, n.get(x.id, (0, 0)), st.get(x.id), private)
        if site_scope.allows(user, x.id)
        else _hidden(x, private)
        for x in svc.listing(db, status, kind)
    ]


@router.post("/sites", response_model=SiteOut, status_code=201)
def create_site(body: SiteIn, db: DB, user: Manager) -> SiteOut:
    return _one(db, svc.create(db, user, body.model_dump()), user)


@router.get("/sites/{site_id}", response_model=SiteOut)
def get_site(site_id: uuid.UUID, db: DB, user: Viewer) -> SiteOut:
    return _one(db, svc.get(db, site_id), user)


@router.patch("/sites/{site_id}", response_model=SiteOut)
def update_site(site_id: uuid.UUID, body: SitePatch, db: DB, user: Manager) -> SiteOut:
    changes = body.model_dump(exclude_unset=True, exclude={"version"})
    return _one(db, svc.update(db, user, site_id, body.version, changes), user)


@router.post("/sites/{site_id}/close", response_model=SiteOut)
def close_site(site_id: uuid.UUID, body: CloseIn, db: DB, user: Manager) -> SiteOut:
    if body.transfer_to_site_id is not None:
        tr.move_all(db, user, site_id, body.transfer_to_site_id, body.closed_on, body.reason, body.version)
    return _one(db, svc.close(db, user, site_id, body.version, body.closed_on, body.reason), user)


@router.post("/sites/{site_id}/reopen", response_model=SiteOut)
def reopen_site(site_id: uuid.UUID, body: VersionIn, db: DB, user: Reopener) -> SiteOut:
    return _one(db, svc.reopen(db, user, site_id, body.version), user)


# ---- transfer slips (ST.4): the only way a device changes site ----------

Transferer = Annotated[User, Depends(require_perm("site.transfer"))]


class TransferIn(BaseModel):
    from_site_id: uuid.UUID
    to_site_id: uuid.UUID
    asset_ids: Annotated[list[uuid.UUID], Field(min_length=1, max_length=500)]
    transfer_on: date | None = None  # today (Bangkok) when left out
    reason: Annotated[str, Field(max_length=500)] = ""
    sender: Line = ""
    receiver: Line = ""
    note: Text = ""


class TransferItemOut(BaseModel):
    asset_id: uuid.UUID
    from_floor_id: uuid.UUID | None
    from_label: str


class TransferOut(BaseModel):
    id: uuid.UUID
    no: str
    from_site_id: uuid.UUID
    to_site_id: uuid.UUID
    transfer_on: date
    reason: str
    sender: str
    receiver: str
    note: str
    created_at: datetime
    cancelled_at: datetime | None
    items: list[TransferItemOut] = []


def _transfer(db: Session, t: SiteTransfer, with_items: bool = True) -> TransferOut:
    out = TransferOut.model_validate(t, from_attributes=True)
    if with_items:
        out.items = [TransferItemOut.model_validate(i, from_attributes=True) for i in tr.items(db, t.id)]
    return out


@router.post("/site-transfers", response_model=TransferOut, status_code=201)
def create_transfer(body: TransferIn, db: DB, user: Transferer) -> TransferOut:
    site_scope.check(user, body.from_site_id)  # both ends at the user's sites
    site_scope.check(user, body.to_site_id)
    return _transfer(db, tr.create(db, user, body.model_dump()))


class TransferPage(BaseModel):
    items: list[TransferOut]
    total: int  # all that match; items holds the newest LIST_MAX


@router.get("/site-transfers", response_model=TransferPage)
def list_transfers(db: DB, user: Viewer, site: uuid.UUID | None = None) -> TransferPage:
    if site is not None:
        site_scope.see(user, site, "ไซต์")  # clamp the filter to the user's sites
    ts, total = tr.listing(db, site, site_scope.sites_of(user))
    return TransferPage(items=[_transfer(db, t, with_items=False) for t in ts], total=total)


def _seen(db: Session, user: User, transfer_id: uuid.UUID) -> SiteTransfer:
    """a transfer is the user's only when both its ends are (as on create)."""
    t = tr.get(db, transfer_id)
    site_scope.see(user, t.from_site_id, "ใบโอน")
    site_scope.see(user, t.to_site_id, "ใบโอน")
    return t


@router.get("/site-transfers/{transfer_id}", response_model=TransferOut)
def get_transfer(transfer_id: uuid.UUID, db: DB, user: Viewer) -> TransferOut:
    return _transfer(db, _seen(db, user, transfer_id))


class CancelIn(BaseModel):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)]


@router.post("/site-transfers/{transfer_id}/cancel", response_model=TransferOut)
def cancel_transfer(transfer_id: uuid.UUID, body: CancelIn, db: DB, user: Transferer) -> TransferOut:
    t = tr.get(db, transfer_id)
    site_scope.check(user, t.from_site_id)
    site_scope.check(user, t.to_site_id)
    return _transfer(db, tr.cancel(db, user, transfer_id, body.reason))


@router.get("/site-transfers/{transfer_id}/slip.pdf")
def transfer_slip(transfer_id: uuid.UUID, db: DB, user: Viewer) -> Response:
    t = _seen(db, user, transfer_id)
    name = f"{t.no}.pdf"
    return Response(
        tr.slip_pdf(db, t),
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{name}"'},
    )
