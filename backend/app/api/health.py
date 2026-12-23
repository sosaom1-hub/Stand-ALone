import logging
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.dbops import maintenance
from app.version import current

router = APIRouter(tags=["health"])
log = logging.getLogger(__name__)


@router.get("/health")
def health(db: Annotated[Session, Depends(get_db)]) -> JSONResponse:
    paused = maintenance.current() is not None  # a restore is swapping the database (writes refused)
    try:
        db.execute(text("select 1"))
    except SQLAlchemyError:
        log.exception("health check: database unreachable")
        return JSONResponse(
            status_code=503, content={"status": "degraded", "db": "error", "maintenance": paused, **current()}
        )
    return JSONResponse(content={"status": "ok", "db": "ok", "maintenance": paused, **current()})


@router.get("/branding")
def branding() -> dict[str, str]:
    """Public: the name and company the login page shows (APP_NAME / COMPANY_NAME in .env)."""
    s = get_settings()
    return {"app_name": s.app_name, "company_name": s.company_name}
