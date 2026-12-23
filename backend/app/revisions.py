"""Write a revision for every change to the tracked tables, inside the same flush.

Hooked on the ORM session, not on each service, so no write path can forget it — form edits, bulk
edits, imports, plan edits and reverts all pass through here. Who and which request come from
`session.info` (set once per request in `auth.deps.current_session`); a revert also sets the
revision it undoes, so everything it writes is tagged `revert`.

Snapshots are whole rows as JSON, minus bookkeeping columns (version, created/updated time) that the
database fills in and that would only make every comparison noisy.
"""

import ipaddress
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import event, insert, inspect
from sqlalchemy.orm import Mapper, Session, UOWTransaction

from app.models import Asset, AssetPlacement, Fixture, Floor, MonitorCheck, NetworkLink, Revision, Room

ENTITY: dict[type, str] = {
    Asset: "asset",
    AssetPlacement: "placement",
    Room: "room",
    Fixture: "fixture",
    Floor: "floor",
    MonitorCheck: "monitor_check",
    NetworkLink: "network_link",
}
MODEL: dict[str, type] = {v: k for k, v in ENTITY.items()}
VOLATILE = frozenset({"version", "created_at", "updated_at"})

ACTOR = "actor_id"  # session.info keys
REQUEST = "request_id"
REVERTS = "reverts_id"


def to_json(v: Any) -> Any:
    if isinstance(v, uuid.UUID | Decimal | ipaddress.IPv4Address | ipaddress.IPv6Address):
        return str(v)
    if isinstance(v, datetime):
        return (v.astimezone(UTC) if v.tzinfo else v).isoformat()  # one zone, so equal times compare equal
    if isinstance(v, date):
        return v.isoformat()
    return v


def from_json(model: type, key: str, v: Any) -> Any:
    """The JSON value back into what the column holds."""
    if v is None:
        return None
    mapper: Mapper[Any] = inspect(model)
    col = mapper.columns[key]
    try:
        py = col.type.python_type
    except NotImplementedError:
        return v
    if py is uuid.UUID:
        return uuid.UUID(v)
    if py is datetime:
        return datetime.fromisoformat(v)
    if py is date:
        return date.fromisoformat(v)
    if py is Decimal:
        return Decimal(v)
    return v


def _keys(model: type) -> list[str]:
    mapper: Mapper[Any] = inspect(model)
    return [c.key for c in mapper.column_attrs if c.key not in VOLATILE]


def snapshot(obj: Any) -> dict[str, Any]:
    """The row as it is now (only loaded attributes: a fresh insert has no server defaults yet)."""
    loaded = inspect(obj).dict
    return {k: to_json(loaded[k]) for k in _keys(type(obj)) if k in loaded}


def _committed(obj: Any) -> dict[str, Any]:
    """The row as the database had it before this flush."""
    st = inspect(obj)
    out: dict[str, Any] = {}
    for k in _keys(type(obj)):
        h = st.attrs[k].history
        if h.deleted:
            out[k] = to_json(h.deleted[0])
        elif k in st.dict:
            out[k] = to_json(st.dict[k])
    return out


def _action(obj: Any, before: dict[str, Any], after: dict[str, Any]) -> str:
    if isinstance(obj, Asset) and before.get("deleted_at") != after.get("deleted_at"):
        return "delete" if after.get("deleted_at") else "restore"
    return "update"


@event.listens_for(Session, "after_flush")
def _record(session: Session, _ctx: UOWTransaction) -> None:
    rows: list[dict[str, Any]] = []

    def add(obj: Any, action: str, before: dict[str, Any] | None, after: dict[str, Any] | None) -> None:
        rows.append(
            {
                "entity": ENTITY[type(obj)],
                "entity_id": inspect(obj).mapper.primary_key_from_instance(obj)[0],
                "action": action,
                "before": before,
                "after": after,
            }
        )

    for obj in session.new:
        if type(obj) in ENTITY:
            add(obj, "create", None, snapshot(obj))
    for obj in session.dirty:
        if type(obj) in ENTITY and session.is_modified(obj, include_collections=False):
            before, after = _committed(obj), snapshot(obj)
            if before != after:
                add(obj, _action(obj, before, after), before, after)
    for obj in session.deleted:
        if type(obj) in ENTITY:
            add(obj, "delete", _committed(obj), None)
    if not rows:
        return
    reverts = session.info.get(REVERTS)
    common = {
        "user_id": session.info.get(ACTOR),
        "request_id": session.info.get(REQUEST),
        "reverts_id": reverts,
    }
    for r in rows:
        if reverts is not None:
            r["action"] = "revert"
        r.update(common)
    session.connection().execute(insert(Revision), rows)
