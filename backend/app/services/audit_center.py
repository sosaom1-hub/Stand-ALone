"""audit_log and revisions as one timeline, newest first, filtered and paged."""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import String, Text, and_, case, cast, func, literal, not_, null, or_, select, union_all
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

from app.audit import audit
from app.models import (
    Asset,
    AssetPlacement,
    AssetType,
    AuditLog,
    Department,
    Floor,
    FloorPlanImage,
    Revision,
    Room,
    Site,
    User,
)
from app.services import audit_th, reports
from app.services.revisions import _day

# revisions already keep these rows whole; their audit_log twin for the same edit would be a second line
TABLE_OF = {
    "asset": "assets",
    "placement": "asset_placements",
    "room": "rooms",
    "fixture": "fixtures",
    "floor": "floors",
    "monitor_check": "monitor_checks",
    "network_link": "network_links",
}
MIRRORED = ("created", "updated", "deleted", "moved", "removed")
# the row a line is about, by name: shown as its target and found by the free-text search
NAMED: dict[str, tuple[Any, tuple[Any, ...]]] = {
    "departments": (Department, (Department.code, Department.name)),
    "users": (User, (User.username, User.display_name)),
    "sites": (Site, (Site.code, Site.name)),
    "assets": (Asset, (Asset.asset_code, Asset.name)),
    "rooms": (Room, (Room.name,)),
    "floors": (Floor, (Floor.name,)),
}
NAME_KEYS = (
    "emp_code",
    "code",
    "doc_no",
    "asset_code",
    "username",
    "name",
    "full_name",
    "no",
    "label",
    "title",
)
# q-audit-readable: housekeeping every row carries, not something anyone changed
HIDDEN = {
    "id",
    "created_by_id",
    "updated_by_id",
    "created_by",
    "updated_by",
    "created_at",
    "updated_at",
    "version",
}
EMPTY: tuple[Any, ...] = (None, "", {}, [])  # a field with nothing on either side says nothing
# an id or code in a field reads as the row's name; one query per kind on a page
REFS: dict[str, tuple[Any, Any, tuple[Any, ...]]] = {
    "site_id": (Site, Site.id, (Site.code, Site.name)),
    "department_id": (Department, Department.id, (Department.name,)),
    "type_code": (AssetType, AssetType.code, (AssetType.name_th,)),
    "floor_id": (Floor, Floor.id, (Floor.name,)),
    "room_id": (Room, Room.id, (Room.name,)),
    "user_id": (User, User.id, (User.display_name,)),
}


@dataclass
class Filter:
    date_from: date | None = None
    date_to: date | None = None
    user_id: uuid.UUID | None = None
    module: str | None = None
    action: str | None = None
    q: str | None = None


def _timeline(f: Filter) -> Any:
    a = select(
        literal("audit").label("source"),
        AuditLog.id,
        AuditLog.at,
        AuditLog.user_id,
        AuditLog.table_name.label("module"),
        AuditLog.action,
        AuditLog.row_id.label("target_id"),
        cast(null(), JSONB).label("before"),
        AuditLog.diff.label("after"),
    ).where(not_(and_(AuditLog.table_name.in_(TABLE_OF.values()), AuditLog.action.in_(MIRRORED))))
    r = select(
        literal("revision"),
        Revision.id,
        Revision.at,
        Revision.user_id,
        case(TABLE_OF, value=Revision.entity, else_=Revision.entity),
        Revision.action,
        cast(Revision.entity_id, String),
        Revision.before,
        Revision.after,
    )
    u = union_all(a, r).subquery()
    conds = []
    if f.date_from:
        conds.append(u.c.at >= _day(f.date_from))
    if f.date_to:
        conds.append(u.c.at < _day(f.date_to + timedelta(days=1)))
    if f.user_id:
        conds.append(u.c.user_id == f.user_id)
    if f.module:
        conds.append(u.c.module == f.module)
    if f.action:
        conds.append(u.c.action == f.action)
    if f.q and f.q.strip():
        like = f"%{f.q.strip()}%"
        conds.append(
            or_(
                cast(u.c.after, Text).ilike(like),
                cast(u.c.before, Text).ilike(like),
                u.c.target_id.ilike(like),
                *(
                    and_(
                        u.c.module == t,
                        u.c.target_id.in_(
                            select(cast(m.id, String)).where(or_(*(c.ilike(like) for c in cols)))
                        ),
                    )
                    for t, (m, cols) in NAMED.items()
                ),
            )
        )
    return u, conds


def _target(*parts: dict[str, Any]) -> str:
    for k in NAME_KEYS:
        for p in parts:
            v = p.get(k)
            if v not in (None, "") and not isinstance(v, dict | list):
                return str(v)
    return ""


def _item(row: Any, who: str | None) -> dict[str, Any]:
    before, after, extra = row.before or {}, row.after, {}
    if row.source == "audit":  # {"before": {...}, "after": {...}, ...} or the values themselves
        d = after if isinstance(after, dict) else {"value": after} if after is not None else {}
        b, a = d.get("before"), d.get("after")
        # {"before", "after"} of an edit, or one side alone: a create's whole object, a delete's last state
        if isinstance(b, dict | None) and isinstance(a, dict | None) and (b or a) is not None:
            before, after = b or {}, a or {}
            extra = {k: v for k, v in d.items() if k not in ("before", "after")}
        else:
            before, after = {}, d
    after = after or {}
    fields = list(dict.fromkeys([*after, *before]))
    changes = [
        {"field": k, "before": before.get(k), "after": after.get(k)}
        for k in fields
        if k not in HIDDEN
        and (row.source == "audit" or before.get(k) != after.get(k))
        and not (before.get(k) in EMPTY and after.get(k) in EMPTY)
    ]
    return {
        "source": row.source,
        "id": row.id,
        "at": row.at,
        "user_id": row.user_id,
        "user_name": who,
        "module": row.module,
        "action": row.action,
        "target_id": row.target_id,
        "target": _target(after, before, extra),
        "changes": changes,
        "extra": extra,
    }


def page(db: Session, f: Filter, page: int, page_size: int) -> tuple[list[dict[str, Any]], int]:
    u, conds = _timeline(f)
    total = db.scalar(select(func.count()).select_from(u).where(*conds)) or 0
    rows = db.execute(
        select(u, User.display_name)
        .outerjoin(User, User.id == u.c.user_id)
        .where(*conds)
        .order_by(u.c.at.desc(), u.c.id.desc())
        .limit(page_size)
        .offset((page - 1) * page_size)
    ).all()
    items = [_item(r, r.display_name) for r in rows]
    for t, (m, cols) in NAMED.items():  # one query per kind of row on this page
        ids = {
            i["target_id"] for i in items if i["module"] == t and not i["target"] and _is_uuid(i["target_id"])
        }
        if ids:
            got = db.execute(select(m.id, *cols).where(m.id.in_(ids)))
            names = {str(r[0]): " · ".join(str(v) for v in r[1:] if v) for r in got}
            for i in items:
                if i["module"] == t and not i["target"]:
                    i["target"] = names.get(i["target_id"] or "", "")
    _place(db, items)
    _refs(db, items)
    return items, total


def _refs(db: Session, items: list[dict[str, Any]]) -> None:
    """q-audit-readable: ids in before/after read as names (the id stays when the row is gone)."""
    want: dict[Any, set[str]] = {}  # per model (each has one key column in REFS)
    for i in items:
        for c in i["changes"]:
            if ref := REFS.get(c["field"]):
                want.setdefault(ref[0], set()).update(
                    str(v) for v in (c["before"], c["after"]) if isinstance(v, str) and v
                )
    names: dict[Any, dict[str, str]] = {}
    for model, keys in want.items():
        _, col, cols = next(r for r in REFS.values() if r[0] is model)
        if model is not AssetType:
            keys = {k for k in keys if _is_uuid(k)}
        if keys:
            got = db.execute(select(col, *cols).where(col.in_(keys)))
            names[model] = {str(r[0]): " · ".join(str(v) for v in r[1:] if v) for r in got}
    for i in items:
        for c in i["changes"]:
            if (ref := REFS.get(c["field"])) and (n := names.get(ref[0])):
                c["before"] = n.get(str(c["before"]), c["before"]) if c["before"] is not None else None
                c["after"] = n.get(str(c["after"]), c["after"]) if c["after"] is not None else None


def _place(db: Session, items: list[dict[str, Any]]) -> None:
    """q-audit-polish: a placement reads "<device> · <floor / room>", a plan image its floor."""

    def ids(module: str) -> set[str]:
        return {
            i["target_id"]
            for i in items
            if i["module"] == module and not i["target"] and _is_uuid(i["target_id"])
        }

    names: dict[str, str] = {}
    if want := ids("asset_placements"):  # a placement's id is its device's id
        got = db.execute(
            select(Asset.id, Asset.name, Floor.name, Room.name)
            .outerjoin(AssetPlacement, AssetPlacement.asset_id == Asset.id)
            .outerjoin(Floor, Floor.id == AssetPlacement.floor_id)
            .outerjoin(Room, Room.id == AssetPlacement.room_id)
            .where(Asset.id.in_(want))
        )
        names |= {
            str(a): " · ".join(x for x in (n, " / ".join(y for y in (f, r) if y)) if x) for a, n, f, r in got
        }
    if want := ids("floor_plan_images"):
        imgs = db.execute(
            select(FloorPlanImage.id, Floor.name)
            .join(Floor, Floor.id == FloorPlanImage.floor_id)
            .where(FloorPlanImage.id.in_(want))
        )
        names |= {str(i): f for i, f in imgs}
    for i in items:
        if not i["target"] and i["module"] in ("asset_placements", "floor_plan_images"):
            i["target"] = names.get(i["target_id"] or "", "")


def _is_uuid(v: str | None) -> bool:
    try:
        uuid.UUID(v or "")
    except ValueError:
        return False
    return True


def options(db: Session) -> dict[str, Any]:
    u, _ = _timeline(Filter())
    users = db.execute(
        select(User.id, User.display_name)
        .where(User.id.in_(select(u.c.user_id).where(u.c.user_id.is_not(None)).distinct()))
        .order_by(User.display_name)
    ).all()
    return {
        "modules": list(db.scalars(select(u.c.module).distinct().order_by(u.c.module))),
        "actions": list(db.scalars(select(u.c.action).distinct().order_by(u.c.action))),
        "users": [{"id": i, "name": n} for i, n in users],
    }


def export(db: Session, user: User, f: Filter) -> tuple[bytes, str, str]:
    """q-audit-export-th: the page's wording, one row per changed field (a line with none keeps one row)."""
    u, conds = _timeline(f)
    reports._too_many(db.scalar(select(func.count()).select_from(u).where(*conds)) or 0)
    items, _ = page(db, f, 1, reports.MAX_ROWS)
    rows = []
    for i in items:
        mod = i["module"]
        head = [
            reports._local(i["at"]),
            i["user_name"] or "ระบบ",
            audit_th.MODULE_TH.get(mod, mod),
            audit_th.action(i["action"]),
            i["target"] or i["target_id"] or "",
        ]
        for c in i["changes"] or [{"field": None, "before": None, "after": None}]:
            k = c["field"]
            rows.append(
                [
                    *head,
                    audit_th.FIELD_TH.get(k, k) if k else "",
                    audit_th.value(c["before"], mod, k or ""),
                    audit_th.value(c["after"], mod, k or ""),
                ]
            )
    filters = [
        f"{k}: {v}"
        for k, v in (
            ("ตั้งแต่", f.date_from),
            ("ถึง", f.date_to),
            ("โมดูล", f.module),
            ("การกระทำ", f.action),
            ("ค้นหา", f.q),
        )
        if v
    ]
    rep = reports.Report(
        "audit",
        "Audit Log",
        ["เวลา", "ผู้ใช้", "โมดูล", "การกระทำ", "เป้าหมาย", "ฟิลด์", "ก่อน", "หลัง"],
        rows,
        filters,
    )
    now = datetime.now(UTC)
    data = reports.to_xlsx(rep, user, now)
    audit(
        db,
        "report_export",
        "reports",
        user_id=user.id,
        diff={"kind": "audit", "format": "xlsx", "rows": len(rows), "filters": filters},
    )
    db.commit()
    return (
        data,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        (f"itops-audit-{now.astimezone(reports.TZ):%Y%m%d-%H%M}.xlsx"),
    )
