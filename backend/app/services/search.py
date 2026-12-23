"""Search across every floor (Task 16): name, code, serial number, IP or hostname → where it is.

Uses the asset table's query (same fields; devices in a rack take the rack's floor and room), ranked in SQL:
an exact match beats one that starts with the text, which beats one that merely contains it; codes and
addresses beat names at the same level. `matched` says which field it was, so the result can show it.
"""

import uuid
from typing import Any

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Asset, Floor, Site
from app.models.site import HQ_ID
from app.schemas.asset import AssetRow
from app.services import assets as assets_svc

FIELDS = assets_svc.MATCH_FIELDS


class SearchHit(BaseModel):
    id: uuid.UUID
    name: str
    type_code: str
    asset_code: str | None
    serial_no: str | None
    ip_address: str | None
    hostname: str | None
    matched: str
    matched_value: str  # what was found in that field, to show beside the name
    placed: bool
    floor_id: uuid.UUID | None
    floor_level: int | None
    floor_name: str | None
    room_name: str | None
    start_floor: int | None
    site_name: str | None = None  # the site, when it is not head office


Places = tuple[dict[uuid.UUID, int], dict[uuid.UUID, str]]


def _places(db: Session) -> Places:
    """Floor levels, and the names of sites other than head office."""
    return (
        {f.id: f.level for f in db.scalars(select(Floor))},
        {s.id: s.name for s in db.scalars(select(Site).where(Site.id != HQ_ID))},
    )


def _rank(row: AssetRow, term: str) -> tuple[int, int, str] | None:
    best: tuple[int, int] | None = None
    for i, field in enumerate(FIELDS):
        value: Any = getattr(row, field, None)
        if value is None:
            continue
        v = str(value).lower()
        score = 0 if v == term else 1 if v.startswith(term) else 2 if term in v else None
        if score is not None and (best is None or (score, i) < best):
            best = (score, i)
    return None if best is None else (best[0], best[1], row.name.lower())


def search(db: Session, q: str, limit: int, sites: frozenset[uuid.UUID] | None = None) -> list[SearchHit]:
    term = q.strip().lower()
    if not term:
        return []
    # the database ranks before it cuts (an exact match is never lost behind hundreds of partial ones);
    # `_rank` then only says which field matched, and keeps the same order
    tq = assets_svc.TableQuery(q=q.strip(), sites=sites, page_size=limit, rank=True, with_total=False)
    rows, _ = assets_svc.table(db, tq)
    ranked = sorted(((r, k) for r in rows if (k := _rank(r, term)) is not None), key=lambda x: x[1])
    places = _places(db) if ranked else ({}, {})
    return [_hit(r, FIELDS[k[1]], places) for r, k in ranked]


def _hit(r: AssetRow, field: str, places: Places) -> SearchHit:
    levels, sites = places
    return SearchHit(
        id=r.id,
        name=r.name,
        type_code=r.type_code,
        asset_code=r.asset_code,
        serial_no=r.serial_no,
        ip_address=r.ip_address,
        hostname=r.hostname,
        matched=field,
        matched_value=str(getattr(r, field) or ""),
        placed=r.floor_id is not None,
        floor_id=r.floor_id,
        floor_level=levels.get(r.floor_id) if r.floor_id else None,
        floor_name=r.floor_name,
        room_name=r.room_name,
        start_floor=r.start_floor,
        site_name=sites.get(r.site_id),
    )


def lookup(db: Session, key: str) -> SearchHit | None:
    """The device a QR label points at (Task 17): its asset code (any case), or its id when it has none."""
    k = key.strip()
    if not k:
        return None
    try:
        by_id: uuid.UUID | None = uuid.UUID(k)
    except ValueError:
        by_id = None
    found = db.scalar(
        select(Asset.id).where(
            Asset.deleted_at.is_(None),
            Asset.id == by_id if by_id else func.lower(Asset.asset_code) == k.lower(),
        )
    )
    if found is None:
        return None
    rows, _ = assets_svc.table(db, assets_svc.TableQuery(ids=(found,), page_size=1, with_total=False))
    if not rows:
        return None
    return _hit(rows[0], "asset_code" if not by_id else "name", _places(db))
