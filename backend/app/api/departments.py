"""Departments (line > division > department). Read: `view` · write: `department.manage`."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.db import get_db
from app.errors import ApiError
from app.models import Department, User
from app.schemas.asset import DepartmentOut
from app.services import departments as svc

router = APIRouter(tags=["departments"])
DB = Annotated[Session, Depends(get_db)]
Viewer = Annotated[User, Depends(require_perm("view"))]
Config = Annotated[User, Depends(require_perm("department.manage"))]

Code = Annotated[str, Field(min_length=1, max_length=32, pattern=r"^\S+$")]
Name = Annotated[str, Field(min_length=1, max_length=128, pattern=r"\S")]
Kind = Literal["line", "division", "department"]
Sort = Annotated[int, Field(ge=0, le=9999)]


class DepartmentIn(BaseModel):
    code: Code
    name: Name
    kind: Kind = "department"
    parent_id: uuid.UUID | None = None
    sort: Sort = 0


class DepartmentPatch(BaseModel):
    version: int
    code: Code | None = None
    name: Name | None = None
    kind: Kind | None = None
    parent_id: uuid.UUID | None = None
    sort: Sort | None = None


@router.get("/departments", response_model=list[DepartmentOut])
def listing(db: DB, _: Viewer) -> list[Department]:
    return svc.listing(db)


@router.post("/departments", response_model=DepartmentOut, status_code=201)
def create(body: DepartmentIn, db: DB, user: Config) -> Department:
    return svc.create(db, user, body.model_dump())


@router.patch("/departments/{department_id}", response_model=DepartmentOut)
def update(department_id: uuid.UUID, body: DepartmentPatch, db: DB, user: Config) -> Department:
    changes = body.model_dump(exclude_unset=True, exclude={"version"})
    if any(v is None for k, v in changes.items() if k != "parent_id"):
        raise ApiError(422, "REQUIRED", "ต้องมีค่า")
    return svc.update(db, user, department_id, body.version, changes)


@router.delete("/departments/{department_id}", status_code=204)
def delete(department_id: uuid.UUID, db: DB, user: Config) -> None:
    svc.delete(db, user, department_id)
