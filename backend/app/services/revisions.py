"""History and item-by-item revert.

Revisions are written by `app/revisions.py` on every flush. Revert writes the row's `before` back:
- the row changed again since (a newer revision of it exists) → 409 REVISION_STALE with the differences;
- undoing a create: an asset is soft-deleted (it stays in the database), anything else is removed;
- undoing a delete re-inserts the row with its old id; an asset's soft delete is undone in place;
- if the old place is now taken in a rack → 409 U_SLOT_OCCUPIED, nothing written.
The revert itself becomes a new revision (`revert`, pointing at the one it undoes); nothing is deleted.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit
from app.config import get_settings
from app.errors import ApiError
from app.models import Asset, AssetEvent, Revision, User
from app.revisions import MODEL, REVERTS, from_json, snapshot
from app.services import placement
from app.services.common import not_found

TZ = ZoneInfo(get_settings().timezone)  # local time of the company (TIMEZONE in .env)
LABEL_KEYS = ("name", "kind")


@dataclass(frozen=True)
class Query:
    entity: str | None = None
    entity_id: uuid.UUID | None = None
    user_id: uuid.UUID | None = None
    date_from: date | None = None  # Bangkok calendar days, both ends included
    date_to: date | None = None
    page: int = 1
    page_size: int = 50


def _day(d: date) -> datetime:
    return datetime.combine(d, time(), TZ)


def changed(before: dict[str, Any] | None, after: dict[str, Any] | None) -> list[str]:
    if before is None or after is None:
        return []
    return sorted(k for k in after.keys() | before.keys() if before.get(k) != after.get(k))


def _labels(db: Session, revs: list[Revision]) -> dict[int, str]:
    """A name a person recognises: the asset's name for placements and checks too."""
    asset_ids: set[uuid.UUID] = set()
    for r in revs:
        snap = r.after or r.before or {}
        if r.entity == "placement":
            asset_ids.add(r.entity_id)
        elif r.entity == "monitor_check" and snap.get("asset_id"):
            asset_ids.add(uuid.UUID(snap["asset_id"]))
        elif r.entity == "network_link":
            asset_ids.update(uuid.UUID(snap[k]) for k in ("a_asset_id", "b_asset_id") if snap.get(k))
    names: dict[uuid.UUID, str] = {
        i: n for i, n in db.execute(select(Asset.id, Asset.name).where(Asset.id.in_(asset_ids)))
    }
    out: dict[int, str] = {}
    for r in revs:
        snap = r.after or r.before or {}
        if r.entity == "placement":
            out[r.id] = names.get(r.entity_id, "")
        elif r.entity == "monitor_check":
            aid = snap.get("asset_id")
            who = names.get(uuid.UUID(aid), "") if aid else ""
            out[r.id] = f"{who} · {snap.get('kind', '')} {snap.get('target', '')}".strip(" ·")
        elif r.entity == "network_link":
            out[r.id] = _cable_label(snap, names)
        else:
            out[r.id] = next((str(snap[k]) for k in LABEL_KEYS if snap.get(k)), "")
    return out


def _cable_label(snap: dict[str, Any], names: dict[uuid.UUID, str]) -> str:
    """ "SW-F1-01 พอร์ต 5 ↔ PC-ACC-01" """

    def end(side: str) -> str:
        aid = snap.get(f"{side}_asset_id")
        who = names.get(uuid.UUID(aid), "") if aid else ""
        port = snap.get(f"{side}_port")
        return f"{who} พอร์ต {port}" if port else who

    return f"{end('a')} ↔ {end('b')}"


def listing(db: Session, q: Query) -> tuple[list[dict[str, Any]], int]:
    conds = []
    if q.entity:
        conds.append(Revision.entity == q.entity)
    if q.entity_id:
        conds.append(Revision.entity_id == q.entity_id)
    if q.user_id:
        conds.append(Revision.user_id == q.user_id)
    if q.date_from:
        conds.append(Revision.at >= _day(q.date_from))
    if q.date_to:
        conds.append(Revision.at < _day(q.date_to + timedelta(days=1)))
    total = db.scalar(select(func.count()).select_from(Revision).where(*conds)) or 0
    undo = aliased(Revision)
    reverted_by = select(func.min(undo.id)).where(undo.reverts_id == Revision.id).scalar_subquery()
    rows = db.execute(
        select(Revision, User.display_name, reverted_by)
        .outerjoin(User, User.id == Revision.user_id)
        .where(*conds)
        .order_by(Revision.id.desc())
        .limit(q.page_size)
        .offset((q.page - 1) * q.page_size)
    ).all()
    labels = _labels(db, [r for r, _, _ in rows])
    items = [
        {
            "id": r.id,
            "at": r.at,
            "user_id": r.user_id,
            "user_name": name,
            "request_id": r.request_id,
            "entity": r.entity,
            "entity_id": r.entity_id,
            "action": r.action,
            "before": r.before,
            "after": r.after,
            "reverts_id": r.reverts_id,
            "reverted_by": by,
            "changed": changed(r.before, r.after),
            "label": labels.get(r.id, ""),
            "revertible": by is None,
        }
        for r, name, by in rows
    ]
    return items, total


def people(db: Session) -> list[dict[str, Any]]:
    """Who has changed anything: for the history page's person filter (names only)."""
    rows = db.execute(
        select(User.id, User.display_name)
        .where(User.id.in_(select(Revision.user_id).where(Revision.user_id.is_not(None)).distinct()))
        .order_by(User.display_name)
    )
    return [{"id": i, "display_name": n} for i, n in rows]


def _current(db: Session, model: type, entity_id: uuid.UUID) -> Any:
    pk = next(iter(model.__mapper__.primary_key))  # type: ignore[attr-defined]
    return db.scalars(
        select(model)
        .where(pk == entity_id)
        .with_for_update(of=model)
        .execution_options(populate_existing=True)
    ).one_or_none()


def _stale(db: Session, rev: Revision, obj: Any) -> ApiError | None:
    newer = db.scalar(
        select(Revision.id)
        .where(and_(Revision.entity == rev.entity, Revision.entity_id == rev.entity_id, Revision.id > rev.id))
        .limit(1)
    )
    exists_now = obj is not None
    if newer is None and exists_now == (rev.after is not None):
        return None
    now = snapshot(obj) if obj is not None else {}
    want = rev.after or {}
    diff = [
        {"field": k, "expected": want.get(k), "current": now.get(k)}
        for k in sorted(want.keys() | now.keys())
        if want.get(k) != now.get(k)
    ]
    return ApiError(
        409,
        "REVISION_STALE",
        "ย้อนไม่ได้ — รายการนี้ถูกแก้ต่อหลังจากนั้นแล้ว ดูค่าปัจจุบันก่อน",
        {"diff": diff, "newer_id": newer},
    )


def _soft_delete(db: Session, a: Asset, user: User, rev: Revision) -> None:
    placement.unplace_for_delete(db, a)
    a.deleted_at = datetime.now(UTC)
    a.deleted_by_id = user.id
    a.delete_reason = f"ย้อนการเพิ่ม (ประวัติ #{rev.id})"
    a.updated_by_id = user.id


def revert(db: Session, rev_id: int, user: User) -> int:
    """Undo one revision; returns the id of the new `revert` revision."""
    rev = db.get(Revision, rev_id)
    if rev is None:
        raise not_found("รายการประวัตินี้")
    model = MODEL[rev.entity]
    obj = _current(db, model, rev.entity_id)
    if (err := _stale(db, rev, obj)) is not None:
        raise err

    db.info[REVERTS] = rev.id
    try:
        if rev.before is None:  # undo a create
            if isinstance(obj, Asset):
                _soft_delete(db, obj, user, rev)
            else:
                db.delete(obj)
        else:
            values = {k: from_json(model, k, v) for k, v in rev.before.items()}
            if obj is None:  # undo a hard delete: same id back
                obj = model(**values)
                db.add(obj)
            else:
                for k, v in values.items():
                    setattr(obj, k, v)
            if isinstance(obj, Asset):
                obj.updated_by_id = user.id
        asset_id = rev.entity_id if rev.entity in ("asset", "placement") else None
        if rev.entity == "monitor_check" and (snap := rev.before or rev.after):
            asset_id = uuid.UUID(snap["asset_id"]) if snap.get("asset_id") else None
        if asset_id is not None and db.get(Asset, asset_id) is not None:
            db.add(
                AssetEvent(
                    asset_id=asset_id,
                    kind="reverted",
                    user_id=user.id,
                    before=rev.after,
                    after=rev.before,
                    reason=f"ย้อนรายการประวัติ #{rev.id}",
                )
            )
        audit(
            db,
            "revert",
            "revisions",
            row_id=rev.id,
            user_id=user.id,
            diff={"entity": rev.entity, "entity_id": str(rev.entity_id), "action": rev.action},
        )
        db.flush()
        new_id = db.scalar(select(func.max(Revision.id)).where(Revision.reverts_id == rev.id))
        db.commit()
    except IntegrityError as e:
        db.rollback()
        if "asset_placements_no_u_overlap" in str(e.orig):
            raise ApiError(409, "U_SLOT_OCCUPIED", "ย้อนไม่ได้ — ช่อง U เดิมมีอุปกรณ์อื่นอยู่แล้ว") from None
        raise ApiError(409, "REVISION_CONFLICT", "ย้อนไม่ได้ — ข้อมูลขัดกับรายการอื่นในระบบ") from None
    except StaleDataError:
        db.rollback()
        raise ApiError(409, "REVISION_STALE", "รายการนี้เพิ่งถูกแก้ กรุณาโหลดใหม่") from None
    finally:
        db.info.pop(REVERTS, None)
    return int(new_id or 0)
