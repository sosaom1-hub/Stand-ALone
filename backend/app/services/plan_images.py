"""Background plan images for floors. Files are sniffed, renamed to a random id, kept outside the web root."""

import hashlib
import re
import uuid
from pathlib import Path
from urllib.parse import unquote

from sqlalchemy import select, update
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app import storage
from app.audit import audit, changed
from app.config import get_settings
from app.errors import ApiError
from app.models import Attachment, Floor, FloorPlanImage, User
from app.schemas.plan_image import PlanImageOut, PlanImageUpdate
from app.services.common import not_found, version_conflict
from app.services.images import sniff_image

MAX_BYTES = 15 * 1024 * 1024
_EXT = {"image/png": ".png", "image/jpeg": ".jpg"}


def too_large() -> ApiError:
    return ApiError(413, "FILE_TOO_LARGE", f"ไฟล์ใหญ่เกิน {MAX_BYTES // (1024 * 1024)} MB")


def _unsupported() -> ApiError:
    return ApiError(415, "UNSUPPORTED_IMAGE", "รองรับเฉพาะไฟล์ภาพ PNG หรือ JPEG")


def clean_filename(raw: str | None) -> str:
    name = unquote(raw or "")[:200]
    return re.sub(r"[\x00-\x1f\x7f/\\]", "", name).strip() or "plan"


def _upload_dir() -> Path:
    d = Path(get_settings().upload_dir)
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    return d


def file_path(att: Attachment) -> Path:
    return _upload_dir() / att.storage_name


def to_out(img: FloorPlanImage, att: Attachment) -> PlanImageOut:
    return PlanImageOut(
        id=img.id,
        floor_id=img.floor_id,
        url=f"/api/v1/plan-images/{img.id}/file",
        filename=att.filename,
        width_px=att.width_px,
        height_px=att.height_px,
        x_m=img.x_m,
        y_m=img.y_m,
        width_m=img.width_m,
        depth_m=img.depth_m,
        opacity=img.opacity,
        is_active=img.is_active,
        version=img.version,
    )


def active_for_floor(db: Session, floor_id: uuid.UUID) -> PlanImageOut | None:
    row = db.execute(
        select(FloorPlanImage, Attachment)
        .join(Attachment, Attachment.id == FloorPlanImage.attachment_id)
        .where(FloorPlanImage.floor_id == floor_id, FloorPlanImage.is_active)
    ).first()
    return to_out(*row) if row else None


def upload(
    db: Session,
    floor_id: uuid.UUID,
    data: bytes,
    content_type: str | None,
    filename: str | None,
    user: User | None,
    x_m: float = 0,
    y_m: float = 0,
    scale: float | None = None,
) -> PlanImageOut:
    """Store `data` as the floor's active plan image. Without `scale` (metres per pixel) the image
    is fitted to the floor width; otherwise it is placed at real size from (x_m, y_m)."""
    floor = db.get(Floor, floor_id)
    if floor is None:
        raise not_found("ชั้น")
    if len(data) > MAX_BYTES:
        raise too_large()
    try:
        mime, w_px, h_px = sniff_image(data)
    except ValueError:
        raise _unsupported() from None
    if (content_type or "").split(";")[0].strip().lower() != mime:
        raise _unsupported()

    width_m = round(w_px * scale, 3) if scale else floor.width_m
    depth_m = round(h_px * scale, 3) if scale else round(floor.width_m * h_px / w_px, 3)

    att_id = uuid.uuid4()
    storage_name = f"{att_id.hex}{_EXT[mime]}"
    target = _upload_dir() / storage_name
    storage.write(target, data)  # encrypted when there is a key file

    try:
        att = Attachment(
            id=att_id,
            owner_type="floor",
            owner_id=floor.id,
            kind="plan_image",
            filename=clean_filename(filename),
            mime=mime,
            size_bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            storage_name=storage_name,
            width_px=w_px,
            height_px=h_px,
            created_by=user.id if user else None,
        )
        db.add(att)
        db.execute(
            update(FloorPlanImage)
            .where(FloorPlanImage.floor_id == floor.id, FloorPlanImage.is_active)
            .values(is_active=False, version=FloorPlanImage.version + 1)
        )
        img = FloorPlanImage(
            id=uuid.uuid4(),
            floor_id=floor.id,
            attachment_id=att_id,
            x_m=x_m,
            y_m=y_m,
            width_m=width_m,
            depth_m=depth_m,
        )
        db.add(img)
        audit(
            db,
            "created",
            "floor_plan_images",
            row_id=img.id,
            user_id=user.id if user else None,
            diff={"floor_id": str(floor.id), "filename": att.filename, "size_bytes": len(data), "mime": mime},
        )
        db.commit()
    except Exception:
        db.rollback()
        target.unlink(missing_ok=True)
        raise
    db.refresh(img)
    return to_out(img, att)


def _get(db: Session, image_id: uuid.UUID) -> tuple[FloorPlanImage, Attachment]:
    img = db.get(FloorPlanImage, image_id)
    if img is None:
        raise not_found("ภาพแบบแปลน")
    att = db.get(Attachment, img.attachment_id)
    if att is None:  # pragma: no cover - FK guarantees it
        raise not_found("ไฟล์ภาพ")
    return img, att


def file_for(db: Session, image_id: uuid.UUID) -> tuple[Path, str]:
    _, att = _get(db, image_id)
    path = file_path(att)
    if not path.is_file():
        raise not_found("ไฟล์ภาพ")
    return path, att.mime


def update_image(db: Session, image_id: uuid.UUID, body: PlanImageUpdate, user: User) -> PlanImageOut:
    img, att = _get(db, image_id)
    if img.version != body.version:
        raise version_conflict(to_out(img, att), PlanImageOut)
    changes = body.model_dump(exclude_unset=True, exclude={"version"}, exclude_none=True)
    if changes.get("is_active") and not img.is_active:
        db.execute(
            update(FloorPlanImage)
            .where(
                FloorPlanImage.floor_id == img.floor_id, FloorPlanImage.is_active, FloorPlanImage.id != img.id
            )
            .values(is_active=False, version=FloorPlanImage.version + 1)
        )
    before = {k: getattr(img, k) for k in changes}
    for k, v in changes.items():
        setattr(img, k, v)
    diff = changed(before, changes)
    audit(db, "updated", "floor_plan_images", row_id=img.id, user_id=user.id, diff=diff)
    try:
        db.commit()
    except StaleDataError:
        db.rollback()
        db.refresh(img)
        raise version_conflict(to_out(img, att), PlanImageOut) from None
    db.refresh(img)
    return to_out(img, att)
