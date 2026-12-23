from pathlib import Path

from fastapi import FastAPI

from app.api import (
    admin_db,
    alerts,
    assets,
    audit,
    auth,
    bulk,
    checks,
    comments,
    dashboard,
    departments,
    health,
    imports,
    labels,
    locations,
    network,
    notify,
    placement,
    plan_images,
    presence,
    reports,
    revisions,
    search,
    sites,
    status,
    users,
)
from app.body_cap import BodyCap
from app.config import get_settings
from app.dbops.maintenance import MaintenanceGate
from app.errors import install_error_handlers
from app.logsafe import install as install_log_filter
from app.production import require_production
from app.security import SecurityHeaders, serve_app

STATIC_DIR = Path(__file__).resolve().parent / "static"  # `npm run build` writes the frontend here


def create_app(static_dir: Path = STATIC_DIR) -> FastAPI:
    require_production()  # nothing in development
    install_log_filter()  # H5
    app = FastAPI(
        title=get_settings().app_name, docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json"
    )
    install_error_handlers(app)
    for r in (
        health.router,
        auth.router,
        users.router,
        assets.router,
        comments.router,
        locations.router,
        placement.router,
        plan_images.router,
        checks.router,
        status.router,
        imports.router,
        alerts.router,
        dashboard.router,
        departments.router,
        reports.router,
        presence.router,
        revisions.router,
        audit.router,
        admin_db.router,
        search.router,
        labels.router,
        notify.router,
        network.router,
        sites.router,
        bulk.router,
    ):
        app.include_router(r, prefix="/api/v1")
    if get_settings().serve_frontend:
        serve_app(app, static_dir)  # only what no route answered
    app.add_middleware(BodyCap)  # every API body ≤ body_max_bytes, but for the raw uploads (own caps)
    app.add_middleware(MaintenanceGate)  # a restore is swapping the database: no writes (503)
    app.add_middleware(SecurityHeaders)  # added last = outermost: the built app's answers get the headers too
    return app


app = create_app()
