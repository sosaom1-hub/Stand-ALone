"""Who is online and where (SPEC §16.10, P6.10): Active < 5 min, idle 5–30 min, gone after that."""

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.sessions import create_session
from app.models import Floor, User, UserSession
from tests.api.test_checks import API, signed_in
from tests.api.test_users_admin import admin
from tests.factories import make_user
from tests.seeds.floor1 import seed_floor1


def other(
    db: Session, username: str, ago: timedelta, view: str | None = None, floor: Floor | None = None
) -> None:
    """Another person's session, last seen `ago` (the test client holds only one cookie)."""
    u = make_user(db, username=username, role="it_support")
    _, s = create_session(db, u, "10.0.0.9", "SecretBrowser/1.0")
    s.last_seen_at = datetime.now(UTC) - ago
    s.presence_view = view
    s.presence_floor_id = floor.id if floor else None
    db.commit()


def people(client: TestClient) -> list[dict[str, Any]]:
    r = client.get(f"{API}/presence")
    assert r.status_code == 200, r.text
    return list(r.json())


def by_name(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {r["display_name"]: r for r in rows}


def test_report_where_i_am_and_see_myself(client: TestClient, db: Session) -> None:
    seed_floor1(db)
    floor = db.scalars(select(Floor)).first()
    assert floor is not None
    h = signed_in(client, db)
    r = client.post(f"{API}/presence", headers=h, json={"view": "floor", "floor_id": str(floor.id)})
    assert r.status_code == 200, r.text
    me = by_name(r.json())["Somchai"]  # the heartbeat answers with the list, saving a round trip
    assert me["state"] == "active"
    assert me["view"] == "floor"
    assert me["floor_id"] == str(floor.id)
    assert me["floor_name"] == floor.name
    assert me["role"] == "it_system"

    client.post(f"{API}/presence", headers=h, json={"view": "dashboard"})
    me = by_name(people(client))["Somchai"]
    assert (me["view"], me["floor_id"], me["floor_name"]) == ("dashboard", None, None)


def test_active_idle_and_gone(client: TestClient, db: Session) -> None:
    """SPEC §16.10 + success criterion: close the tab for 5 minutes → no longer Active."""
    seed_floor1(db)
    floor = db.scalars(select(Floor)).first()
    signed_in(client, db)
    other(db, "fresh", timedelta(minutes=4), "floor", floor)
    other(db, "away", timedelta(minutes=6), "reports")
    other(db, "gone", timedelta(minutes=31), "dashboard")
    rows = by_name(people(client))
    assert rows["Fresh"]["state"] == "active"
    assert rows["Fresh"]["floor_name"] == (floor.name if floor else None)
    assert rows["Away"]["state"] == "idle"
    assert "Gone" not in rows
    order = [r["state"] for r in people(client)]
    assert order == sorted(order)  # active before idle


def test_one_row_per_person_from_their_newest_session(client: TestClient, db: Session) -> None:
    signed_in(client, db)
    other(db, "twotabs", timedelta(minutes=20), "users")
    old = db.scalars(select(UserSession).where(UserSession.presence_view == "users")).one()
    user = db.get(User, old.user_id)
    assert user is not None
    _, newer = create_session(db, user, None, None)  # a second tab/device, just now
    newer.presence_view = "import"
    db.commit()
    rows = [r for r in people(client) if r["display_name"] == "Twotabs"]
    assert len(rows) == 1
    assert (rows[0]["state"], rows[0]["view"]) == ("active", "import")


def test_no_ip_or_user_agent_for_anyone(client: TestClient, db: Session) -> None:
    """SPEC §16.10: only the Admin users page may show those — not this list, not even to an Admin."""
    admin(client, db)
    other(db, "watched", timedelta(minutes=1), "dashboard")
    body = client.get(f"{API}/presence").text
    assert "10.0.0.9" not in body
    assert "SecretBrowser" not in body
    for row in people(client):
        assert set(row) == {
            "user_id",
            "display_name",
            "role",
            "state",
            "view",
            "floor_id",
            "floor_name",
            "last_seen_at",
        }


def test_the_history_page_is_a_place(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    assert client.post(f"{API}/presence", headers=h, json={"view": "history"}).status_code == 200
    assert client.post(f"{API}/presence", headers=h, json={"view": "database"}).status_code == 200


def test_bad_reports_are_refused(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    assert client.post(f"{API}/presence", headers=h, json={"view": "hacker"}).status_code == 422
    r = client.post(
        f"{API}/presence",
        headers=h,
        json={"view": "floor", "floor_id": "00000000-0000-0000-0000-000000000000"},
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "UNKNOWN_FLOOR"


def test_a_floor_is_only_kept_for_the_floor_view(client: TestClient, db: Session) -> None:
    seed_floor1(db)
    floor = db.scalars(select(Floor)).first()
    assert floor is not None
    h = signed_in(client, db)
    client.post(f"{API}/presence", headers=h, json={"view": "users", "floor_id": str(floor.id)})
    assert by_name(people(client))["Somchai"]["floor_id"] is None


def test_users_page_shows_who_is_active(client: TestClient, db: Session) -> None:
    admin(client, db)
    other(db, "away", timedelta(minutes=10), "dashboard")
    other(db, "gone", timedelta(hours=2), "dashboard")
    rows = {u["username"]: u for u in client.get(f"{API}/users").json()}
    assert rows["boss"]["presence"] == "active"
    assert rows["away"]["presence"] == "idle"
    assert rows["gone"]["presence"] is None
