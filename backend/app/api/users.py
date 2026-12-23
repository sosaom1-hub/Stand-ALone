import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.db import get_db
from app.models import User
from app.schemas.users import PasswordReset, UserAdminOut, UserCreate, UserCreated, UserUpdate
from app.services import users as svc

router = APIRouter(prefix="/users", tags=["users"])
DB = Annotated[Session, Depends(get_db)]
Manage = Annotated[User, Depends(require_perm("user.manage"))]


@router.get("", response_model=list[UserAdminOut])
def list_users(db: DB, _: Manage) -> list[UserAdminOut]:
    return svc.list_users(db)


@router.post("", response_model=UserCreated, status_code=201)
def create_user(body: UserCreate, db: DB, actor: Manage) -> UserCreated:
    user, temp = svc.create(db, body, actor)
    return UserCreated(user=user, temporary_password=temp)


@router.patch("/{user_id}", response_model=UserAdminOut)
def update_user(user_id: uuid.UUID, body: UserUpdate, db: DB, actor: Manage) -> UserAdminOut:
    return svc.update(db, user_id, body, actor)


@router.post("/{user_id}/unlock", response_model=UserAdminOut)
def unlock_user(user_id: uuid.UUID, db: DB, actor: Manage) -> UserAdminOut:
    return svc.unlock(db, user_id, actor)


@router.post("/{user_id}/reset-password", response_model=PasswordReset)
def reset_password(user_id: uuid.UUID, db: DB, actor: Manage) -> PasswordReset:
    return PasswordReset(temporary_password=svc.reset_password(db, user_id, actor))


@router.post("/{user_id}/reset-mfa", response_model=UserAdminOut)
def reset_mfa(user_id: uuid.UUID, db: DB, actor: Manage) -> UserAdminOut:
    return svc.reset_mfa(db, user_id, actor)
