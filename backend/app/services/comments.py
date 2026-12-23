"""Comments on assets. Plain text only; the frontend renders it with textContent.

Anyone with `comment.write` may comment and edit their own; deleting someone else's needs
`comment.moderate`. Deleting is soft: the entry stays, the text is withheld.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth.permissions import has_perm
from app.errors import ApiError
from app.models import AssetComment, User
from app.schemas.asset import CommentIn, CommentOut, UserRef
from app.services import assets


def out(c: AssetComment) -> CommentOut:
    gone = c.deleted_at is not None
    return CommentOut(
        id=c.id,
        asset_id=c.asset_id,
        author=UserRef.model_validate(c.author),
        body=None if gone else c.body,
        created_at=c.created_at,
        edited_at=c.edited_at,
        deleted_at=c.deleted_at,
        deleted_by_name=c.deleted_by.display_name if c.deleted_by else None,
    )


def list_for(db: Session, asset_id: uuid.UUID) -> list[CommentOut]:
    assets.get(db, asset_id)
    stmt = (
        select(AssetComment)
        .where(AssetComment.asset_id == asset_id)
        .order_by(AssetComment.created_at.desc(), AssetComment.id.desc())
    )
    return [out(c) for c in db.scalars(stmt).unique()]


def add(db: Session, asset_id: uuid.UUID, body: CommentIn, actor: User) -> CommentOut:
    a = assets.get(db, asset_id)
    if a.deleted_at is not None:
        raise ApiError(409, "ASSET_DELETED", "อุปกรณ์นี้ถูกลบแล้ว")
    c = AssetComment(id=uuid.uuid4(), asset_id=a.id, author_id=actor.id, body=body.body)
    db.add(c)
    audit(db, "created", "asset_comments", row_id=c.id, user_id=actor.id, diff={"asset_id": str(a.id)})
    db.commit()
    db.refresh(c)
    return out(c)


def _get(db: Session, comment_id: uuid.UUID) -> AssetComment:
    c = db.get(AssetComment, comment_id)
    if c is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบคอมเมนต์")
    if c.deleted_at is not None:
        raise ApiError(409, "COMMENT_DELETED", "คอมเมนต์นี้ถูกลบแล้ว")
    return c


def edit(db: Session, comment_id: uuid.UUID, body: CommentIn, actor: User) -> CommentOut:
    c = _get(db, comment_id)
    if c.author_id != actor.id:  # nobody rewrites someone else's words, Admin included
        raise ApiError(403, "NOT_AUTHOR", "แก้ไขได้เฉพาะคอมเมนต์ของตัวเอง")
    if body.body != c.body:
        audit(
            db,
            "updated",
            "asset_comments",
            row_id=c.id,
            user_id=actor.id,
            diff={"before": c.body, "after": body.body},
        )
        c.body = body.body
        c.edited_at = datetime.now(UTC)
        db.commit()
        db.refresh(c)
    return out(c)


def delete(db: Session, comment_id: uuid.UUID, actor: User) -> None:
    c = _get(db, comment_id)
    if c.author_id != actor.id and not has_perm(actor.role, "comment.moderate"):
        raise ApiError(403, "NOT_AUTHOR", "ลบได้เฉพาะคอมเมนต์ของตัวเอง")
    c.deleted_at = datetime.now(UTC)
    c.deleted_by_id = actor.id
    audit(db, "deleted", "asset_comments", row_id=c.id, user_id=actor.id, diff={"asset_id": str(c.asset_id)})
    db.commit()
