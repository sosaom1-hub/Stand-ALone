import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.auth import site_scope
from app.auth.deps import require_perm
from app.db import get_db
from app.models import User
from app.schemas.asset import Lifecycle
from app.services import reports as svc
from app.services.assets import STATUS_LIST, TableQuery, floor_list

router = APIRouter(tags=["reports"])
DB = Annotated[Session, Depends(get_db)]
Export = Annotated[User, Depends(require_perm("report.export"))]


@router.get("/reports/{kind}")
def report(  # noqa: PLR0913 — one query parameter per filter the table offers
    kind: str,
    db: DB,
    user: Export,
    format: Literal["xlsx", "csv", "pdf"] = "xlsx",  # noqa: A002 — public query name
    q: Annotated[str | None, Query(max_length=100)] = None,
    type: Annotated[str | None, Query(max_length=1000)] = None,  # noqa: A002 — public; "a,b" = any of them
    floor: Annotated[str | None, Query(max_length=2000)] = None,  # "a,b" = any of them
    room: uuid.UUID | None = None,
    status: Annotated[str | None, Query(max_length=200, pattern=STATUS_LIST)] = None,  # "a,b" too
    is_asset: bool | None = None,
    lifecycle: Lifecycle | None = None,
    department: uuid.UUID | None = None,
    site: uuid.UUID | None = None,
    warranty_before: date | None = None,
    warranty_after: date | None = None,
    ids: Annotated[str | None, Query(max_length=200_000)] = None,
    cols: Annotated[str | None, Query(max_length=500)] = None,
    sort: Annotated[str, Query(pattern=r"^-?[a-z_]{1,20}$")] = "name",
    days: int = 90,
    date_from: date | None = None,
    date_to: date | None = None,
) -> Response:
    """A report as a file. The asset register uses the same filters as GET /assets."""
    tq = TableQuery(
        q=q,
        type_code=type,
        floor_ids=floor_list(floor),
        room_id=room,
        status=status,
        is_asset=is_asset,
        lifecycle=lifecycle,
        department_id=department,
        site_id=site,
        sites=site_scope.sites_of(user),
        warranty_before=warranty_before,
        warranty_after=warranty_after,
        ids=svc.parse_ids(ids),
        sort=sort,
    )
    p = svc.Params(
        table=tq,
        cols=tuple(c for c in (cols or "").split(",") if c) or None,
        days=days,
        date_from=date_from,
        date_to=date_to,
    )
    data, media, name = svc.export(db, kind, format, p, user)
    return Response(
        content=data, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"'}
    )
