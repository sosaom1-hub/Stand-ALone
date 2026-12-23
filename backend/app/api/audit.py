"""the audit log of every module, for admin and IT System."""

import uuid
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.db import get_db
from app.models import User
from app.services import audit_center as svc

router = APIRouter(prefix="/audit", tags=["audit"])
DB = Annotated[Session, Depends(get_db)]
Auditor = Annotated[User, Depends(require_perm("audit.view"))]
Text = Annotated[str | None, Query(max_length=100)]


def _filter(  # noqa: PLR0913 - one query parameter per filter
    date_from: Annotated[date | None, Query(alias="from")] = None,
    date_to: Annotated[date | None, Query(alias="to")] = None,
    user: uuid.UUID | None = None,
    module: Text = None,
    action: Text = None,
    q: Text = None,
) -> svc.Filter:
    return svc.Filter(date_from, date_to, user, module, action, q)


Filtered = Annotated[svc.Filter, Depends(_filter)]


@router.get("")
def timeline(
    db: DB,
    _: Auditor,
    f: Filtered,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> dict[str, Any]:
    """Newest first. Dates are Bangkok calendar days, both ends included."""
    items, total = svc.page(db, f, page, page_size)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/options")
def options(db: DB, _: Auditor) -> dict[str, Any]:
    return svc.options(db)


@router.get("/export")
def export(db: DB, user: Auditor, f: Filtered) -> Response:
    data, media, name = svc.export(db, user, f)
    return Response(data, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"'})
