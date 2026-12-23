"""Company sites: the register, closing and reopening.

Head office (`HQ_ID`) is the default owner of every building and device and is never closed. A site is
never deleted: closing keeps it and its history, read-only. Devices change site only through a transfer
(ST.4), so a site still holding devices in use cannot close.
"""

import uuid
from datetime import date
from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit, changed
from app.errors import ApiError
from app.models import Asset, Building, Floor, Site, User
from app.models.site import HQ_ID
from app.revisions import to_json
from app.services.common import not_found

# the 77 provinces by their 2-digit code (กรมการปกครอง)
PROVINCES = frozenset(
    f"{n}"
    for n in (
        *range(10, 28),
        *range(30, 50),
        *range(50, 59),
        *range(60, 68),
        *range(70, 78),
        *range(80, 87),
        *range(90, 97),
    )
)
IN_USE = ("in_use", "spare", "in_repair")  # what may not stay behind at a closed site
SHOWN = (
    "code",
    "name",
    "kind",
    "province_code",
    "address",
    "lat",
    "lon",
    "contact_name",
    "contact_phone",
    "contact_hours",
    "contact_email",
    "status",
    "opened_on",
    "closed_on",
    "close_reason",
    "notes",
    "sort",
)


def _view(x: Site) -> dict[str, Any]:
    return {k: to_json(getattr(x, k)) for k in SHOWN}


def get(db: Session, id_: uuid.UUID) -> Site:
    x = db.get(Site, id_)
    if x is None:
        raise not_found("ไซต์")
    return x


def live(db: Session, id_: uuid.UUID) -> Site:
    """A site devices may be added to or placed at."""
    x = db.get(Site, id_)
    if x is None:
        raise ApiError(422, "UNKNOWN_SITE", "ไม่พบไซต์ที่เลือก")
    if x.status != "active":
        raise ApiError(422, "SITE_CLOSED", f"ไซต์ {x.name} จบแล้ว")
    return x


def floor_site(db: Session, floor_id: uuid.UUID) -> uuid.UUID | None:
    q = select(Building.site_id).join(Floor, Floor.building_id == Building.id).where(Floor.id == floor_id)
    return db.scalar(q)


def same_site(asset_site: uuid.UUID, other: uuid.UUID | None) -> None:
    """A device sits only on a floor (or in a rack) of its own site."""
    if other is not None and other != asset_site:
        raise ApiError(422, "OTHER_SITE", "ชั้นหรือตู้นี้อยู่คนละไซต์กับอุปกรณ์ — โอนย้ายไซต์ก่อน")


def counts(db: Session) -> dict[uuid.UUID, tuple[int, int]]:
    """Per site: devices (not deleted), and how many of them are registered assets."""
    q = (
        select(Asset.site_id, func.count(), func.count(case((Asset.is_asset, 1))))
        .where(Asset.deleted_at.is_(None))
        .group_by(Asset.site_id)
    )
    return {s: (n, a) for s, n, a in db.execute(q).all()}


def listing(db: Session, status: str | None = None, kind: str | None = None) -> list[Site]:
    s = select(Site).order_by(Site.sort, Site.code)
    if status:
        s = s.where(Site.status == status)
    if kind:
        s = s.where(Site.kind == kind)
    return list(db.scalars(s))


def _check(body: dict[str, Any]) -> None:
    p = body.get("province_code")
    if p is not None and p not in PROVINCES:
        raise ApiError(422, "UNKNOWN_PROVINCE", "รหัสจังหวัดไม่ถูกต้อง")
    if body.get("kind") == "hq":
        raise ApiError(422, "ONE_HQ", "มีสำนักงานใหญ่ได้แห่งเดียว")


def _coords(x: Site) -> None:
    if (x.lat is None) != (x.lon is None):
        raise ApiError(422, "BAD_COORDS", "ใส่ละติจูดและลองจิจูดคู่กัน หรือเว้นว่างทั้งคู่")


def _commit(db: Session) -> None:
    try:
        db.commit()
    except StaleDataError:
        db.rollback()
        raise ApiError(409, "VERSION_CONFLICT", "มีคนแก้ไซต์นี้ไปก่อน — โหลดใหม่แล้วลองอีกครั้ง") from None
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "DUPLICATE_CODE", "รหัสไซต์นี้มีอยู่แล้ว") from None


def _locked(db: Session, id_: uuid.UUID, version: int) -> Site:
    x = get(db, id_)
    if version != x.version:
        raise ApiError(409, "VERSION_CONFLICT", "มีคนแก้ไซต์นี้ไปก่อน — โหลดใหม่แล้วลองอีกครั้ง")
    return x


def create(db: Session, user: User, body: dict[str, Any]) -> Site:
    _check(body)
    body["code"] = body["code"].strip().upper()
    x = Site(id=uuid.uuid4(), created_by=user.id, **body)
    _coords(x)
    db.add(x)
    audit(db, "site_create", "sites", row_id=x.id, user_id=user.id, diff={"after": _view(x)})
    _commit(db)
    db.refresh(x)
    return x


def update(db: Session, user: User, id_: uuid.UUID, version: int, changes: dict[str, Any]) -> Site:
    x = _locked(db, id_, version)
    if x.status == "closed":
        raise ApiError(409, "SITE_CLOSED", "ไซต์นี้จบแล้ว แก้ไขไม่ได้ — เปิดไซต์อีกครั้งก่อน")
    if x.id == HQ_ID and changes.get("kind", "hq") != "hq":
        raise ApiError(422, "ONE_HQ", "สำนักงานใหญ่เปลี่ยนประเภทไม่ได้")
    _check({**changes, "kind": None} if x.id == HQ_ID else changes)
    if "code" in changes:
        changes["code"] = changes["code"].strip().upper()
    before = _view(x)
    for k, v in changes.items():
        setattr(x, k, v)
    _coords(x)
    audit(db, "site_update", "sites", row_id=x.id, user_id=user.id, diff=changed(before, _view(x)))
    _commit(db)
    db.refresh(x)
    return x


def close(db: Session, user: User, id_: uuid.UUID, version: int, closed_on: date, reason: str) -> Site:
    x = _locked(db, id_, version)
    if x.id == HQ_ID:
        raise ApiError(422, "CANNOT_CLOSE_HQ", "สำนักงานใหญ่จบไม่ได้")
    if x.status == "closed":
        raise ApiError(409, "SITE_CLOSED", "ไซต์นี้จบไปแล้ว")
    if x.opened_on is not None and closed_on < x.opened_on:
        raise ApiError(422, "BAD_DATES", "วันจบต้องไม่ก่อนวันเปิด")
    left = db.scalar(
        select(func.count())
        .select_from(Asset)
        .where(Asset.site_id == x.id, Asset.deleted_at.is_(None), Asset.lifecycle.in_(IN_USE))
    )
    if left:
        raise ApiError(
            409,
            "SITE_HAS_ASSETS",
            f"ยังมีอุปกรณ์ใช้งานอยู่ในไซต์ {left} ชิ้น — โอนย้ายออก หรือเปลี่ยนสถานะเป็นเลิกใช้/จำหน่ายก่อน",
            {"count": left},
        )
    before = _view(x)
    x.status, x.closed_on, x.close_reason = "closed", closed_on, reason
    audit(db, "site_close", "sites", row_id=x.id, user_id=user.id, diff=changed(before, _view(x)))
    _commit(db)
    db.refresh(x)
    return x


def reopen(db: Session, user: User, id_: uuid.UUID, version: int) -> Site:
    x = _locked(db, id_, version)
    if x.status != "closed":
        raise ApiError(409, "SITE_OPEN", "ไซต์นี้ยังเปิดอยู่")
    before = _view(x)
    x.status, x.closed_on = "active", None  # the reason stays, as a note of the earlier close
    audit(db, "site_reopen", "sites", row_id=x.id, user_id=user.id, diff=changed(before, _view(x)))
    _commit(db)
    db.refresh(x)
    return x
