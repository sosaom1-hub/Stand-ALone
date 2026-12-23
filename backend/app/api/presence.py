from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.deps import current_session, require_perm
from app.db import get_db
from app.models import User, UserSession
from app.schemas.presence import PresenceIn, PresenceOut
from app.services import presence as svc

router = APIRouter(prefix="/presence", tags=["presence"])
DB = Annotated[Session, Depends(get_db)]
View = Annotated[User, Depends(require_perm("view"))]


@router.get("", response_model=list[PresenceOut])
def online(db: DB, _: View) -> list[dict[str, Any]]:
    """Everyone seen in the last 30 minutes, Active first."""
    return svc.online(db)


@router.post("", response_model=list[PresenceOut])
def report(
    body: PresenceIn, db: DB, _: View, s: Annotated[UserSession, Depends(current_session)]
) -> list[dict[str, Any]]:
    """Heartbeat from a visible tab: where it is now. Answers with the list, like GET."""
    svc.report(db, s, body.view, body.floor_id)
    return svc.online(db)
