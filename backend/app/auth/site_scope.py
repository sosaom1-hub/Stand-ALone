"""an IT Support / Operator limited to some sites. The one place that decides; the API calls it on
the list, detail and write paths of assets, MA, stocktake and repairs (the UI only hides)."""

import uuid

from sqlalchemy import ColumnElement, true

from app.errors import ApiError
from app.models import User
from app.services.common import not_found

UNLIMITED = frozenset({"admin", "it_system"})


def sites_of(user: User) -> frozenset[uuid.UUID] | None:
    """The sites this user is kept to; None = every site."""
    if user.role in UNLIMITED or not user.site_ids:
        return None
    return frozenset(user.site_ids)


def allows(user: User, site_id: uuid.UUID | None) -> bool:
    s = sites_of(user)
    return s is None or site_id in s


def where(user: User, column: ColumnElement[uuid.UUID]) -> ColumnElement[bool]:
    s = sites_of(user)
    return true() if s is None else column.in_(s)


def see(user: User, site_id: uuid.UUID | None, what: str) -> None:
    """Reading something of another site: as if it did not exist."""
    if not allows(user, site_id):
        raise not_found(what)


def check(user: User, site_id: uuid.UUID | None) -> None:
    """Writing to another site: refused."""
    if not allows(user, site_id):
        raise ApiError(403, "SITE_SCOPE", "ไม่มีสิทธิ์ในไซต์นี้")
