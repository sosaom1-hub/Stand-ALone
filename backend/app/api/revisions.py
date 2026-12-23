import uuid
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import site_scope
from app.auth.deps import require_perm
from app.db import get_db
from app.models import Asset, User
from app.schemas.revisions import Person, Reverted, RevisionPage
from app.services import revisions as svc

router = APIRouter(prefix="/revisions", tags=["revisions"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
Revert = Annotated[User, Depends(require_perm("revision.revert"))]
Entity = Literal["asset", "placement", "room", "fixture", "floor", "monitor_check", "network_link"]


@router.get("", response_model=RevisionPage)
def history(
    db: DB,
    me: View,
    entity: Entity | None = None,
    entity_id: uuid.UUID | None = None,
    user: uuid.UUID | None = None,
    date_from: Annotated[date | None, Query(alias="from")] = None,
    date_to: Annotated[date | None, Query(alias="to")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> RevisionPage:
    """Newest first. Dates are Bangkok calendar days, both ends included."""
    if entity == "asset" and entity_id and (a := db.get(Asset, entity_id)) is not None:
        site_scope.see(me, a.site_id, "ทรัพย์สิน")
    q = svc.Query(entity, entity_id, user, date_from, date_to, page, page_size)
    items, total = svc.listing(db, q)
    return RevisionPage.model_validate({"items": items, "total": total, "page": page, "page_size": page_size})


@router.get("/people", response_model=list[Person])
def people(db: DB, _: View) -> list[dict[str, Any]]:
    """Everyone who has changed something — the history page filters by them."""
    return svc.people(db)


@router.post("/{revision_id}/revert", response_model=Reverted)
def revert(revision_id: int, db: DB, user: Revert) -> Reverted:
    return Reverted(revision_id=svc.revert(db, revision_id, user))
