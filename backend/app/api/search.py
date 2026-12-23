from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import site_scope
from app.auth.deps import require_perm
from app.db import get_db
from app.errors import ApiError
from app.models import Asset, User
from app.services import search as svc

router = APIRouter(tags=["search"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]


@router.get("/search", response_model=list[svc.SearchHit])
def search(
    db: DB,
    user: View,
    q: Annotated[str, Query(max_length=100)] = "",
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> list[svc.SearchHit]:
    """Find a device on any floor by name, asset code, serial number, IP or hostname (Task 16)."""
    return svc.search(db, q, limit, site_scope.sites_of(user))


@router.get("/assets/lookup/{key}", response_model=svc.SearchHit)
def lookup(key: str, db: DB, user: View) -> svc.SearchHit:
    """What a QR label points at (Task 17): the device by asset code or id, and where it is."""
    hit = svc.lookup(db, key[:100])
    a = db.get(Asset, hit.id) if hit else None
    if hit is None or (a is not None and not site_scope.allows(user, a.site_id)):
        raise ApiError(404, "NOT_FOUND", "ไม่พบอุปกรณ์นี้ (อาจถูกลบแล้ว หรือรหัสบนป้ายไม่ตรงกับทะเบียน)")
    return hit
