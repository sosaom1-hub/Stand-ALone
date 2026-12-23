"""Asset registry rules. Routers stay thin; everything that writes goes through here."""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import String, and_, case, cast, false, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit
from app.auth import site_scope
from app.errors import ApiError
from app.models import (
    Asset,
    AssetComment,
    AssetEvent,
    AssetPlacement,
    AssetStatus,
    AssetType,
    Department,
    Floor,
    Rack,
    Room,
    User,
)
from app.models.site import HQ_ID
from app.schemas.asset import AssetBulk, AssetCreate, AssetDelete, AssetOut, AssetRow, AssetUpdate
from app.services import placement, sites

EDITABLE = (
    "name",
    "type_code",
    "asset_code",
    "vendor",
    "model",
    "serial_no",
    "service_tag",
    "hostname",
    "ip_address",
    "mac_address",
    "os_firmware",
    "custodian",
    "purchase_date",
    "warranty_end",
    "purchase_price",
    "invoice_no",
    "invoice_date",
    "lifecycle",
    "is_asset",
    "notes",
    "look",  # kept in `extra`; a property on Asset
)


def _json(v: Any) -> Any:
    if isinstance(v, date | datetime):
        return v.isoformat()
    if isinstance(v, Decimal):
        return str(v)
    if v is not None and not isinstance(v, str | int | float | bool):
        return str(v)  # inet / macaddr objects
    return v


def _snapshot(a: Asset) -> dict[str, Any]:
    return {k: _json(getattr(a, k)) for k in EDITABLE}


def _check_type(db: Session, code: str) -> AssetType:
    t = db.get(AssetType, code)
    if t is None or not t.is_active:
        raise ApiError(422, "UNKNOWN_TYPE", f"ไม่รู้จักประเภทอุปกรณ์ '{code}'")
    return t


def _commit_unique(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        if "asset_code" in str(e.orig):
            raise ApiError(409, "DUPLICATE_ASSET_CODE", "รหัสทรัพย์สินนี้มีอยู่ในระบบแล้ว") from None
        raise


def _event(
    db: Session,
    a: Asset,
    kind: str,
    user: User,
    before: Any = None,
    after: Any = None,
    reason: str | None = None,
) -> None:
    db.add(AssetEvent(asset_id=a.id, kind=kind, user_id=user.id, before=before, after=after, reason=reason))
    audit(
        db,
        kind,
        "assets",
        row_id=a.id,
        user_id=user.id,
        diff={"before": before, "after": after, "reason": reason} if (before or after or reason) else None,
    )


def get(db: Session, asset_id: uuid.UUID) -> Asset:
    a = db.get(Asset, asset_id)
    if a is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบอุปกรณ์")
    return a


def _conflict(a: Asset) -> ApiError:
    return ApiError(
        409,
        "VERSION_CONFLICT",
        "มีผู้อื่นแก้ไขอุปกรณ์นี้ไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่",
        {"current": AssetOut.model_validate(a).model_dump(mode="json")},
    )


def _locked_for_write(db: Session, asset_id: uuid.UUID, version: int) -> Asset:
    a = get(db, asset_id)
    if a.deleted_at is not None:
        raise ApiError(409, "ASSET_DELETED", "อุปกรณ์นี้ถูกลบแล้ว ต้องกู้คืนก่อนแก้ไข")
    if a.version != version:
        raise _conflict(a)
    return a


_ST = "(ok|warn|down|nodata|maintenance|unmonitored)"
STATUS_LIST = f"^{_ST}(,{_ST})*$"  # ?status=down,warn (q-asset-multi-filter)


def floor_list(raw: str | None) -> tuple[uuid.UUID, ...] | None:
    """?floor=a,b: any of these floors."""
    if not raw:
        return None
    try:
        return tuple(uuid.UUID(x) for x in raw.split(",") if x.strip()) or None
    except ValueError:
        raise ApiError(422, "BAD_FLOOR", "ชั้นที่เลือกไม่ถูกต้อง") from None


@dataclass(frozen=True)
class TableQuery:
    """GET /assets. Every field is optional; `page` starts at 1."""

    q: str | None = None
    type_code: str | None = None  # "a,b": any of these types
    floor_ids: tuple[uuid.UUID, ...] | None = None  # any of these floors (q-asset-multi-filter)
    room_id: uuid.UUID | None = None
    status: str | None = None  # asset_status values or "unmonitored", "a,b" = any of them
    is_asset: bool | None = None
    lifecycle: str | None = None
    department_id: uuid.UUID | None = None
    site_id: uuid.UUID | None = None
    sites: frozenset[uuid.UUID] | None = None  # the user's sites; None = every site
    warranty_before: date | None = None
    warranty_after: date | None = None  # with warranty_before: "expires within …" (dashboard KPI)
    include_deleted: bool = False
    placed: bool | None = None  # False = not on any floor yet (or taken off): the arrange panel's to-do list
    ids: tuple[uuid.UUID, ...] | None = None  # "only these" (export of selected rows)
    sort: str = "name"
    page: int = 1
    page_size: int = 50
    # search: best match of `q` first — exact, then starts with, then contains; codes before names —
    # so the page cut never drops an exact match. Off for the table, which sorts by `sort`.
    rank: bool = False
    with_total: bool = True  # False: skip the COUNT (the header search never shows a total)


def _like(term: str) -> str:
    return term.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# the fields search matches, best first at the same level (app.services.search reads the same order)
MATCH_FIELDS = (
    "asset_code",
    "serial_no",
    "ip_address",
    "hostname",
    "name",
    "service_tag",
    "model",
    "mac_address",
)


def _match_text(field: str) -> Any:
    if field == "ip_address":
        return func.host(Asset.ip_address)
    if field == "mac_address":
        return cast(Asset.mac_address, String)
    return func.lower(getattr(Asset, field))


def _match_rank(term: str, like_term: str) -> Any:
    """10 × (0 exact · 1 starts with · 2 contains) + the field's place in MATCH_FIELDS; best field wins."""
    scores = [
        case(
            (_match_text(f) == term, i),
            (_match_text(f).like(f"{like_term}%", escape="\\"), 10 + i),
            (_match_text(f).like(f"%{like_term}%", escape="\\"), 20 + i),
            else_=99,
        )
        for i, f in enumerate(MATCH_FIELDS)
    ]
    return func.least(*scores)


def table(db: Session, tq: TableQuery) -> tuple[list[AssetRow], int]:
    """One page of the asset table with where each asset is (a rack's contents take the rack's floor/room)."""
    p = aliased(AssetPlacement)
    cp = aliased(AssetPlacement)  # the container's placement
    floor_id = func.coalesce(p.floor_id, cp.floor_id)
    room_id = func.coalesce(p.room_id, cp.room_id)
    start_floor = Asset.extra["start_floor"].as_integer()
    comments = (
        select(func.count())
        .where(AssetComment.asset_id == Asset.id, AssetComment.deleted_at.is_(None))
        .correlate(Asset)
        .scalar_subquery()
    )
    stmt = (
        select(
            Asset,
            floor_id.label("floor_id"),
            Floor.name,
            room_id.label("room_id"),
            Room.name,
            start_floor,
            AssetStatus.status,
            Department.name,
            comments,
        )
        .outerjoin(p, p.asset_id == Asset.id)
        .outerjoin(cp, cp.asset_id == p.container_id)
        .outerjoin(Floor, Floor.id == floor_id)
        .outerjoin(Room, Room.id == room_id)
        .outerjoin(AssetStatus, AssetStatus.asset_id == Asset.id)
        .outerjoin(Department, Department.id == Asset.department_id)
    )
    if not tq.include_deleted:
        stmt = stmt.where(Asset.deleted_at.is_(None))
    if tq.ids is not None:
        stmt = stmt.where(Asset.id.in_(tq.ids))
    if tq.type_code:  # one code, or several as "a,b"
        stmt = stmt.where(Asset.type_code.in_([c for c in tq.type_code.split(",") if c]))
    if tq.lifecycle:
        stmt = stmt.where(Asset.lifecycle == tq.lifecycle)
    if tq.is_asset is not None:
        stmt = stmt.where(Asset.is_asset.is_(tq.is_asset))
    if tq.department_id:
        stmt = stmt.where(Asset.department_id == tq.department_id)
    if tq.site_id:
        stmt = stmt.where(Asset.site_id == tq.site_id)
    if tq.sites is not None:
        stmt = stmt.where(Asset.site_id.in_(tq.sites))
    if tq.warranty_before:
        stmt = stmt.where(Asset.warranty_end < tq.warranty_before)
    if tq.warranty_after:
        stmt = stmt.where(Asset.warranty_end >= tq.warranty_after)
    if tq.status:
        wanted = tq.status.split(",")
        known = [s for s in wanted if s != "unmonitored"]
        stmt = stmt.where(
            or_(
                AssetStatus.status.in_(known),
                AssetStatus.asset_id.is_(None) if "unmonitored" in wanted else false(),
            )
        )
    if tq.placed is not None:
        stmt = stmt.where(floor_id.isnot(None) if tq.placed else floor_id.is_(None))
    if tq.room_id:
        stmt = stmt.where(room_id == tq.room_id)
    if tq.floor_ids:
        levels = list(db.scalars(select(Floor.level).where(Floor.id.in_(tq.floor_ids))))
        # imported items wait for placement on their starting floor
        stmt = stmt.where(or_(floor_id.in_(tq.floor_ids), and_(floor_id.is_(None), start_floor.in_(levels))))
    ranked: Any = None
    if tq.q and tq.q.strip():
        term = _like(tq.q)
        like = f"%{term}%"
        stmt = stmt.where(
            or_(
                *(
                    func.lower(c).like(like, escape="\\")
                    for c in (
                        Asset.name,
                        Asset.asset_code,
                        Asset.serial_no,
                        Asset.service_tag,
                        Asset.hostname,
                        Asset.model,
                    )
                ),
                func.host(Asset.ip_address).like(f"{term}%", escape="\\"),
                cast(Asset.mac_address, String).like(like, escape="\\"),
            )
        )
        if tq.rank:
            ranked = _match_rank(tq.q.strip().lower(), term)
    total = (
        db.scalar(select(func.count()).select_from(stmt.with_only_columns(Asset.id).subquery())) or 0
        if tq.with_total
        else -1
    )
    desc = tq.sort.startswith("-")
    key = tq.sort.lstrip("-")
    col: Any = {"floor": Floor.name, "status": AssetStatus.status}.get(key) or getattr(Asset, key)
    order = (col.desc() if desc else col.asc()).nulls_last()
    orders: list[Any] = [order, Asset.name, Asset.id]
    if ranked is not None:
        orders = [ranked, func.lower(Asset.name), Asset.id]
    page = stmt.order_by(*orders).limit(tq.page_size).offset((tq.page - 1) * tq.page_size)
    rows = db.execute(page).unique()
    out = []
    for a, f_id, f_name, r_id, r_name, sf, st, dep, n in rows:
        row = AssetRow.model_validate(a)
        row.department_id = a.department_id
        row.department_name = dep
        row.floor_id, row.floor_name, row.room_id, row.room_name = f_id, f_name, r_id, r_name
        row.start_floor = sf if f_id is None else None
        row.status = st
        row.comment_count = n or 0
        out.append(row)
    return out, total


def create(db: Session, body: AssetCreate, user: User) -> Asset:
    t = _check_type(db, body.type_code)
    site_id = sites.live(db, body.site_id or HQ_ID).id
    extra: dict[str, Any] = {}
    if body.start_floor_id is not None:
        level = db.scalar(select(Floor.level).where(Floor.id == body.start_floor_id))
        if level is None:
            raise ApiError(422, "UNKNOWN_FLOOR", "ไม่พบชั้นที่เลือก")
        sites.same_site(site_id, sites.floor_site(db, body.start_floor_id))
        extra["start_floor"] = level  # same as an imported item waiting to be placed
    a = Asset(
        id=uuid.uuid4(),
        site_id=site_id,
        **body.model_dump(exclude={"u_capacity", "start_floor_id", "look", "site_id"}),
        extra=extra if body.look is None else {**extra, "look": body.look},
        created_by_id=user.id,
        updated_by_id=user.id,
    )
    db.add(a)
    placement.ensure_rack_row(db, a, t, body.u_capacity)  # no flush: the INSERT must happen at commit
    _event(db, a, "created", user, after=_snapshot(a))
    _commit_unique(db)  # INSERT happens here, so a duplicate code becomes a clean 409
    db.refresh(a)
    return a


def _apply(db: Session, a: Asset, changes: dict[str, Any], user: User) -> bool:
    """Set `changes` on `a` and write its events; False when nothing actually changed."""
    keys = (*EDITABLE, *(k for k in changes if k not in EDITABLE))  # department_id comes from bulk edits
    before_all = {k: _json(getattr(a, k)) for k in keys}
    for k, v in changes.items():
        setattr(a, k, v)
    after_all = {k: _json(getattr(a, k)) for k in keys}
    changed = [k for k in changes if before_all[k] != after_all[k]]
    if not changed:
        return False
    a.updated_by_id = user.id
    if "is_asset" in changed:  # "เป็น/ไม่เป็นทรัพย์สิน" is tracked on its own
        changed.remove("is_asset")
        _event(
            db,
            a,
            "asset_flag_changed",
            user,
            before={"is_asset": before_all["is_asset"]},
            after={"is_asset": after_all["is_asset"]},
        )
    if changed:
        kind = "lifecycle_changed" if changed == ["lifecycle"] else "updated"
        _event(
            db,
            a,
            kind,
            user,
            before={k: before_all[k] for k in changed},
            after={k: after_all[k] for k in changed},
        )
    return True


def bulk_update(db: Session, body: AssetBulk, user: User) -> list[Asset]:
    """Same change on up to BULK_MAX assets, all or nothing."""
    changes = body.fields.model_dump(exclude_unset=True)
    dep = changes.get("department_id")
    if dep is not None and db.get(Department, dep) is None:
        raise ApiError(422, "UNKNOWN_DEPARTMENT", "ไม่พบหน่วยงานนี้")
    want = {i.id: i.version for i in body.items}
    found = {
        a.id: a
        for a in db.scalars(select(Asset).where(Asset.id.in_(want)).with_for_update(of=Asset)).unique()
    }
    for a in found.values():  # every one of them at the user's sites, and where they go
        site_scope.check(user, a.site_id)
    if changes.get("site_id"):
        site_scope.check(user, changes["site_id"])
    missing = [str(i) for i in want if i not in found]
    if missing:
        db.rollback()
        raise ApiError(404, "NOT_FOUND", "ไม่พบอุปกรณ์บางรายการ", {"ids": missing})
    gone = [str(i) for i, a in found.items() if a.deleted_at is not None]
    if gone:
        db.rollback()
        raise ApiError(409, "ASSET_DELETED", "มีอุปกรณ์ที่ถูกลบแล้วอยู่ในรายการ", {"ids": gone})
    stale = [str(i) for i, a in found.items() if a.version != want[i]]
    if stale:
        db.rollback()
        raise ApiError(409, "VERSION_CONFLICT", "มีผู้อื่นแก้ไขบางรายการไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่", {"ids": stale})
    for i in want:
        _apply(db, found[i], changes, user)
    try:
        db.commit()
    except StaleDataError:
        db.rollback()
        raise ApiError(409, "VERSION_CONFLICT", "มีผู้อื่นแก้ไขบางรายการไปก่อนแล้ว กรุณาโหลดข้อมูลใหม่") from None
    out = [found[i] for i in want]
    for a in out:
        db.refresh(a)
    return out


def update(db: Session, asset_id: uuid.UUID, body: AssetUpdate, user: User) -> Asset:
    a = _locked_for_write(db, asset_id, body.version)
    changes = body.model_dump(exclude_unset=True, exclude={"version"})
    if changes.get("type_code") and changes["type_code"] != a.type_code:
        new_type = _check_type(db, changes["type_code"])
        holds = db.scalar(select(AssetPlacement.asset_id).where(AssetPlacement.container_id == a.id).limit(1))
        if holds:
            raise ApiError(409, "CONTAINER_NOT_EMPTY", "เปลี่ยนประเภทตู้ไม่ได้ ตู้นี้ยังมีอุปกรณ์อยู่")
        placed = db.get(AssetPlacement, a.id)
        if placed is not None and placed.mode == "rack_u" and not new_type.rack_mountable:
            raise ApiError(409, "NOT_RACK_MOUNTABLE", "อุปกรณ์อยู่ในช่อง U — ย้ายออกจากตู้ก่อนเปลี่ยนเป็นประเภทนี้")
        if not new_type.is_container and db.get(Rack, a.id) is not None:
            db.delete(db.get(Rack, a.id))
        db.flush()
        placement.ensure_rack_row(db, a, new_type, None)
    if "name" in changes and changes["name"] is None:
        del changes["name"]
    if not _apply(db, a, changes, user):
        db.rollback()
        return get(db, asset_id)
    try:
        _commit_unique(db)
    except StaleDataError:
        db.rollback()
        raise _conflict(get(db, asset_id)) from None
    db.refresh(a)
    return a


def soft_delete(db: Session, asset_id: uuid.UUID, body: AssetDelete, user: User) -> None:
    a = _locked_for_write(db, asset_id, body.version)
    was_at = placement.unplace_for_delete(db, a)
    a.deleted_at = datetime.now(UTC)
    a.deleted_by_id = user.id
    a.delete_reason = body.reason
    a.updated_by_id = user.id
    _event(db, a, "deleted", user, before={"placement": was_at} if was_at else None, reason=body.reason)
    try:
        db.commit()
    except StaleDataError:
        db.rollback()
        raise _conflict(get(db, asset_id)) from None


def restore(db: Session, asset_id: uuid.UUID, user: User) -> Asset:
    a = get(db, asset_id)
    if a.deleted_at is None:
        raise ApiError(409, "NOT_DELETED", "อุปกรณ์นี้ไม่ได้ถูกลบ")
    reason = a.delete_reason
    a.deleted_at = None
    a.deleted_by_id = None
    a.delete_reason = None
    a.updated_by_id = user.id
    _event(db, a, "restored", user, before={"delete_reason": reason})
    db.commit()
    db.refresh(a)
    return a


def events(db: Session, asset_id: uuid.UUID) -> list[AssetEvent]:
    get(db, asset_id)
    stmt = (
        select(AssetEvent)
        .where(AssetEvent.asset_id == asset_id)
        .order_by(AssetEvent.at.desc(), AssetEvent.id.desc())
    )
    return list(db.scalars(stmt).unique())
