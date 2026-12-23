from typing import Annotated

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth.deps import require_perm
from app.main import app
from app.models import User
from tests.api.test_auth import login
from tests.factories import make_user


@pytest.mark.parametrize(
    ("role", "status"), [("it_operator", 403), ("it_support", 403), ("it_system", 403), ("admin", 200)]
)
def test_users_list_needs_user_manage(client: TestClient, db: Session, role: str, status: int) -> None:
    make_user(db, role=role)
    login(client)
    r = client.get("/api/v1/users")
    assert r.status_code == status
    if status == 403:
        assert r.json()["error"]["code"] == "FORBIDDEN"
    else:
        assert [u["username"] for u in r.json()] == ["somchai"]


def test_users_list_requires_login(client: TestClient) -> None:
    assert client.get("/api/v1/users").status_code == 401


@pytest.mark.parametrize(
    ("role", "status"), [("it_operator", 403), ("it_support", 403), ("it_system", 200), ("admin", 200)]
)
def test_require_perm_follows_the_table(client: TestClient, db: Session, role: str, status: int) -> None:
    def probe(user: Annotated[User, Depends(require_perm("floorplan.edit"))]) -> dict[str, str]:
        return {"role": user.role}

    # Registered on the real app so the test-DB dependency override applies.
    app.add_api_route("/probe", probe, methods=["GET"])
    try:
        make_user(db, role=role)
        login(client)
        assert client.get("/probe").status_code == status
    finally:
        app.router.routes.pop()


def test_unknown_permission_fails_at_definition() -> None:
    with pytest.raises(KeyError):
        require_perm("asset.eat")


def test_me_lists_permissions(client: TestClient, db: Session) -> None:
    make_user(db, role="it_operator")
    login(client)
    perms = client.get("/api/v1/auth/me").json()["permissions"]
    assert "view" in perms and "comment.write" in perms
    assert "asset.edit" not in perms
