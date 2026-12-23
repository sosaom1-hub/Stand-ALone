import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth import site_scope
from app.auth.deps import require_perm
from app.db import get_db
from app.models import Asset, User
from app.schemas.asset import CommentIn, CommentOut
from app.services import comments as svc

router = APIRouter(tags=["comments"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]
Write = Annotated[User, Depends(require_perm("comment.write"))]


def _see(db: Session, user: User, asset_id: uuid.UUID) -> None:
    a = db.get(Asset, asset_id)  # (an unknown id: the service says 404)
    if a is not None:
        site_scope.see(user, a.site_id, "ทรัพย์สิน")


@router.get("/assets/{asset_id}/comments", response_model=list[CommentOut])
def list_comments(asset_id: uuid.UUID, db: DB, user: View) -> list[CommentOut]:
    _see(db, user, asset_id)
    return svc.list_for(db, asset_id)


@router.post("/assets/{asset_id}/comments", response_model=CommentOut, status_code=201)
def add_comment(asset_id: uuid.UUID, body: CommentIn, db: DB, user: Write) -> CommentOut:
    _see(db, user, asset_id)
    return svc.add(db, asset_id, body, user)


@router.patch("/comments/{comment_id}", response_model=CommentOut)
def edit_comment(comment_id: uuid.UUID, body: CommentIn, db: DB, user: Write) -> CommentOut:
    return svc.edit(db, comment_id, body, user)


@router.delete("/comments/{comment_id}", status_code=204)
def delete_comment(comment_id: uuid.UUID, db: DB, user: Write) -> None:
    svc.delete(db, comment_id, user)
