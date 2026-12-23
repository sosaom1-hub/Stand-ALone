import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import storage
from app.auth.deps import require_perm
from app.db import get_db
from app.models import User
from app.schemas.plan_image import PlanCoord, PlanImageOut, PlanImageUpdate
from app.services import plan_images as svc

router = APIRouter(tags=["plan-images"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
PlanEdit = Annotated[User, Depends(require_perm("floorplan.edit"))]
Scale = Annotated[
    float | None, Query(gt=0, le=10, description="metres per pixel; omit to fit the floor width")
]


async def _read_limited(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > svc.MAX_BYTES:
        raise svc.too_large()
    buf = bytearray()
    async for part in request.stream():
        buf += part
        if len(buf) > svc.MAX_BYTES:
            raise svc.too_large()
    return bytes(buf)


@router.post("/floors/{floor_id}/plan-image", response_model=PlanImageOut, status_code=201)
async def upload_plan_image(
    floor_id: uuid.UUID,
    request: Request,
    db: DB,
    user: PlanEdit,
    x_m: Annotated[PlanCoord, Query()] = 0,
    y_m: Annotated[PlanCoord, Query()] = 0,
    scale: Scale = None,
) -> PlanImageOut:
    """Raw image body (Content-Type image/png or image/jpeg). Optional X-Filename header (URL-encoded)."""
    data = await _read_limited(request)
    return await run_in_threadpool(
        svc.upload,
        db,
        floor_id,
        data,
        request.headers.get("content-type"),
        request.headers.get("x-filename"),
        user,
        x_m,
        y_m,
        scale,
    )


@router.get("/plan-images/{image_id}/file")
def plan_image_file(image_id: uuid.UUID, db: DB, _: View) -> Response:
    path, mime = svc.file_for(db, image_id)
    return storage.response(
        path,
        media_type=mime,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=86400",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


@router.patch("/plan-images/{image_id}", response_model=PlanImageOut)
def update_plan_image(image_id: uuid.UUID, body: PlanImageUpdate, db: DB, user: PlanEdit) -> PlanImageOut:
    return svc.update_image(db, image_id, body, user)
