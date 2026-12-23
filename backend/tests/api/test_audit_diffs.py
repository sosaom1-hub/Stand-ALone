"""q-audit-center: every edit leaves an audit_log line with what each changed field was before and after;
sealed fields (phone, email, mobile) say that they changed, never the value."""

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog, User
from app.schemas.plan_image import PlanImageUpdate
from app.services import plan_images
from tests.api.test_plan_images import floor1, png  # noqa: F401 - floor1 is a fixture
from tests.factories import make_user


def last(db: Session, table: str) -> dict[str, Any]:
    row = db.scalars(
        select(AuditLog).where(AuditLog.table_name == table).order_by(AuditLog.id.desc())
    ).first()
    assert row is not None and row.diff is not None
    return row.diff


def me(db: Session) -> User:
    return make_user(db, role="admin")


def test_plan_image_edit_keeps_before_and_after(db: Session, floor1: Any) -> None:  # noqa: F811
    u = me(db)
    img = plan_images.upload(db, floor1.id, png(40, 20), "image/png", "plan.png", u)
    plan_images.update_image(db, img.id, PlanImageUpdate(version=img.version, opacity=0.4), u)
    d = last(db, "floor_plan_images")
    assert d["after"] == {"opacity": 0.4} and "opacity" in d["before"]
