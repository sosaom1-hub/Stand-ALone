from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth import site_scope
from app.auth.deps import require_perm
from app.config import get_settings
from app.db import get_db
from app.errors import ApiError
from app.models import Asset, AssetType, User
from app.services import labels as svc
from app.services.reports import TZ, parse_ids

router = APIRouter(tags=["labels"])
DB = Annotated[Session, Depends(get_db)]
AssetEdit = Annotated[User, Depends(require_perm("asset.edit"))]


@router.get("/labels")
def print_labels(request: Request, db: DB, user: AssetEdit, ids: Annotated[str, Query()] = "") -> Response:
    """QR labels for the chosen devices as an A4 PDF (Task 17). The QR opens `<site>/a/<code>` on a phone."""
    chosen = parse_ids(ids)
    if not chosen:
        raise ApiError(422, "NO_IDS", "เลือกอุปกรณ์ที่จะพิมพ์ป้ายก่อน")
    if len(chosen) > svc.MAX_LABELS:
        raise ApiError(422, "TOO_MANY_LABELS", f"พิมพ์ได้ครั้งละไม่เกิน {svc.MAX_LABELS} ป้าย (10 แผ่น)")
    found = {
        a.id: a for a in db.scalars(select(Asset).where(Asset.id.in_(chosen), Asset.deleted_at.is_(None)))
    }
    if len(found) != len(set(chosen)):
        raise ApiError(404, "NOT_FOUND", "บางรายการไม่พบหรือถูกลบแล้ว — โหลดหน้าใหม่แล้วเลือกอีกครั้ง")
    for a in found.values():
        site_scope.see(user, a.site_id, "ทรัพย์สิน")
    types = {t.code: t.name_th for t in db.scalars(select(AssetType))}
    # the address people reach this site by: set PUBLIC_URL once served over the LAN; else the one asked on
    base = get_settings().public_url or str(request.base_url)
    data = svc.render([found[i] for i in dict.fromkeys(chosen)], types, base)
    audit(db, "labels_print", "assets", user_id=user.id, diff={"count": len(found)})
    db.commit()
    name = f"itops-labels-{datetime.now(UTC).astimezone(TZ):%Y%m%d-%H%M}.pdf"
    return Response(
        data, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}"'}
    )
