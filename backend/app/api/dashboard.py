from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.db import get_db
from app.models import User
from app.services import dashboard as svc

router = APIRouter(tags=["dashboard"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]


@router.get("/dashboard/summary")
def summary(db: DB, _: View) -> dict[str, Any]:
    """Everything the home page shows, in one call."""
    return svc.summary(db)
