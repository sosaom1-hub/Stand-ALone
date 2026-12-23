"""The 3D look of a device is its own field (CR.4), not a guess from its name.

A printer added from the copier card is a floor-standing MFP; renaming it keeps that. `look` lives in
`assets.extra` (no new column), is editable, shows in the floor detail, and is in the change history.
"""

import uuid
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import Asset, Floor
from tests.api.test_asset_table import floor1
from tests.api.test_placement import API, new_asset, place, signed_in

__all__ = ["floor1"]  # fixture


def patch(client: TestClient, h: dict[str, str], a: dict[str, Any], **body: Any) -> dict[str, Any]:
    r = client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": a["version"], **body})
    assert r.status_code == 200, r.text
    return dict(r.json())


def test_a_copier_keeps_its_look_when_renamed_and_the_floor_plan_says_so(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="เครื่องถ่ายเอกสาร ใหม่", type_code="printer", look="mfp")
    assert a["look"] == "mfp"
    a = patch(client, h, a, name="Printer ชั้น 1 โซนบัญชี")
    assert a["look"] == "mfp"
    assert (
        place(client, h, a["id"], mode="floor", version=0, floor_id=str(floor1.id), x_m=4, y_m=4).status_code
        == 200
    )
    floor = client.get(f"{API}/floors/{floor1.id}").json()
    brief = next(x["asset"] for x in floor["assets"] if x["asset"]["id"] == a["id"])
    assert brief["look"] == "mfp"


def test_look_is_optional_editable_and_checked(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="HP LaserJet", type_code="printer")
    assert a["look"] is None  # not chosen: the plan guesses from the name, as before
    a = patch(client, h, a, look="standard")
    assert a["look"] == "standard"
    a = patch(client, h, a, look=None)
    assert a["look"] is None
    r = client.patch(
        f"{API}/assets/{a['id']}", headers=h, json={"version": a["version"], "look": "spaceship"}
    )
    assert r.status_code == 422


def test_look_sits_beside_other_extra_data_and_is_in_the_history(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = new_asset(client, h, name="สแกนเนอร์", type_code="printer")
    row = db.get(Asset, uuid.UUID(a["id"]))
    assert row is not None
    row.extra = {"start_floor": 2}
    db.commit()
    a = client.get(f"{API}/assets/{a['id']}").json()
    a = patch(client, h, a, look="mfp")
    db.expire_all()
    row = db.get(Asset, uuid.UUID(a["id"]))
    assert row is not None and row.extra == {"start_floor": 2, "look": "mfp"}
    events = client.get(f"{API}/assets/{a['id']}/events").json()
    assert any((e.get("after") or {}).get("look") == "mfp" for e in events)
