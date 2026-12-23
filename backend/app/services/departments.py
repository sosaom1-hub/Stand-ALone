"""Lines, divisions and departments: set by IT System and up. Deleted only when nothing points at it."""

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.audit import audit, changed
from app.errors import ApiError
from app.models import Asset, Department, User
from app.services.common import not_found

CONFLICT = ApiError(409, "VERSION_CONFLICT", "มีคนแก้โครงสร้างนี้ไปก่อน — โหลดใหม่แล้วลองอีกครั้ง")


def listing(db: Session) -> list[Department]:
    return list(db.scalars(select(Department).order_by(Department.sort, Department.code, Department.kind)))


PARENT = {"line": None, "division": "line", "department": "division"}  # the kind each one may sit under


def _check(db: Session, d: Department) -> None:
    """line > division > department: each under its own parent kind or nowhere; a line under nothing."""
    if d.parent_id is not None:
        parent = db.get(Department, d.parent_id)
        if parent is None or parent.id == d.id or parent.kind != PARENT[d.kind]:
            raise ApiError(422, "BAD_PARENT", "แผนกอยู่ใต้ฝ่าย ฝ่ายอยู่ใต้สาย และสายไม่อยู่ใต้ใคร")
    kids = db.scalars(select(Department.kind).where(Department.parent_id == d.id))
    if any(PARENT[k] != d.kind for k in kids):
        raise ApiError(422, "HAS_DEPARTMENTS", "ยังมีหน่วยงานอยู่ข้างใต้ ย้ายออกก่อน")


def _view(d: Department) -> dict[str, Any]:
    return {"code": d.code, "name": d.name, "kind": d.kind, "parent_id": str(d.parent_id or "")}


def _save(
    db: Session, user: User, d: Department, action: str, before: dict[str, Any] | None = None
) -> Department:
    with db.no_autoflush:  # a duplicate code must reach the commit below, as 409
        _check(db, d)
    audit(
        db,
        action,
        "departments",
        row_id=d.id,
        user_id=user.id,
        diff=changed(before, _view(d)) if before else _view(d),
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "CODE_TAKEN", "มีรหัสนี้แล้ว") from None
    except StaleDataError:
        db.rollback()
        raise CONFLICT from None
    db.refresh(d)
    return d


def create(db: Session, user: User, body: dict[str, Any]) -> Department:
    d = Department(id=uuid.uuid4(), **body)
    db.add(d)
    return _save(db, user, d, "department_created")


def update(db: Session, user: User, id_: uuid.UUID, version: int, changes: dict[str, Any]) -> Department:
    d = db.get(Department, id_)
    if d is None:
        raise not_found("แผนก")
    if d.version != version:
        raise CONFLICT
    before = _view(d)
    for k, v in changes.items():
        setattr(d, k, v)
    return _save(db, user, d, "department_updated", before)


def delete(db: Session, user: User, id_: uuid.UUID) -> None:
    d = db.get(Department, id_)
    if d is None:
        raise not_found("แผนก")
    # every table with a key to departments; a deleted or retired device still points here
    held = {
        "หน่วยงานย่อย": Department.parent_id,
        "อุปกรณ์": Asset.department_id,
    }
    found = [
        f"{label} {n}"
        for label, col in held.items()
        if (n := db.scalar(select(func.count()).where(col == d.id)))
    ]
    if found:
        raise ApiError(409, "UNIT_NOT_EMPTY", f"ลบไม่ได้ ยังมี{' · '.join(found)} — ย้ายออกก่อน")
    audit(
        db,
        "department_deleted",
        "departments",
        row_id=d.id,
        user_id=user.id,
        diff={"code": d.code, "name": d.name},
    )
    db.delete(d)
    db.commit()
