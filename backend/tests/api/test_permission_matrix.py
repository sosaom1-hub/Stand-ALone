"""Every API endpoint × every role, generated from the permission table (SPEC §16.16).

Each route's required permission is read from its `require_perm` dependency, so a new endpoint is covered
automatically — and an endpoint without one fails `test_every_endpoint_declares_a_permission`.
"""

import re
import uuid
from typing import Any

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth.permissions import ROLES, has_perm
from app.main import app
from tests.api.test_auth import login
from tests.factories import make_user

PUBLIC = {
    "/api/v1/health",
    "/api/v1/branding",
    "/api/v1/auth/login",
    # the second sign-in step (SPEC §19.4): before any session, the one-time challenge is the credential
    "/api/v1/auth/login/mfa",
    "/api/v1/auth/mfa/setup",
    "/api/v1/auth/mfa/setup/confirm",
    # one's own 2FA: any signed-in user, CSRF-checked (SPEC §19.3)
    "/api/v1/auth/mfa",
    "/api/v1/auth/mfa/backup-codes",
    "/api/v1/auth/mfa/reenroll",
    "/api/v1/auth/mfa/reenroll/confirm",
    "/api/v1/auth/mfa/trusted-devices",
    "/api/v1/auth/logout",
    "/api/v1/auth/me",
    "/api/v1/auth/change-password",
    # the company (Microsoft) sign-in (SPEC §46): before any session; off unless OIDC_ENABLED
    "/api/v1/auth/sso",
    "/api/v1/auth/oidc/start",
    "/api/v1/auth/oidc/callback",
}


def _perm_of(route: APIRoute) -> str | None:
    stack = list(route.dependant.dependencies)
    while stack:
        d = stack.pop()
        p = getattr(d.call, "perm", None)
        if p:
            return str(p)
        stack.extend(d.dependencies)
    return None


def _api_routes(routes: list[Any], prefix: str = "") -> list[tuple[str, APIRoute]]:
    """Flatten routes; newer FastAPI wraps included routers (`include_context` + `original_router`)."""
    out: list[tuple[str, APIRoute]] = []
    for r in routes:
        if isinstance(r, APIRoute):
            out.append((prefix + r.path, r))
        elif hasattr(r, "include_context") and hasattr(r, "original_router"):
            out += _api_routes(r.original_router.routes, prefix + r.include_context.prefix)
    return out


ROUTES = [
    (method, path, _perm_of(r))
    for path, r in _api_routes(app.routes)
    if path.startswith("/api/v1") and path not in PUBLIC
    for method in sorted(r.methods - {"HEAD", "OPTIONS"})
]


def test_every_endpoint_declares_a_permission() -> None:
    missing = [f"{m} {p}" for m, p, perm in ROUTES if perm is None]
    assert missing == []
    assert len(ROUTES) > 30


def _url(path: str) -> str:
    return re.sub(r"\{[^}]+\}", str(uuid.uuid4()), path)


@pytest.mark.parametrize("role", ROLES)
def test_each_role_gets_exactly_its_permissions(
    client: TestClient, db: Session, role: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db, username=f"u-{role}", role=role)
    headers = {"X-CSRF-Token": login(client, f"u-{role}")}
    wrong: list[str] = []
    for method, path, perm in ROUTES:
        assert perm is not None
        body: Any = {} if method in ("POST", "PUT", "PATCH", "DELETE") else None
        r = client.request(method, _url(path), headers=headers, json=body)
        forbidden = r.status_code == 403 and r.json().get("error", {}).get("code") == "FORBIDDEN"
        if forbidden == has_perm(role, perm):  # allowed but refused, or refused but let through
            wrong.append(f"{method} {path} [{perm}] → {r.status_code}")
    assert wrong == []
