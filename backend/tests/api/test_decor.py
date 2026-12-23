"""Decor on the plan (SPEC §16.12, P6.13): a fixture kind `decor` naming a catalog model; desks and
cabinets may name one too. Decor is not an asset: never in the asset table or the reports."""

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import Floor
from tests.api.test_floors import floor1, signed_in

API = "/api/v1/fixtures"
__all__ = ["floor1"]  # fixture
PLANT = {
    "kind": "decor",
    "x_m": 2,
    "y_m": 2,
    "w_m": 0.5,
    "d_m": 0.5,
    "h_m": 1.6,
    "props": {"model": "plant-tall"},
}


def make(client: TestClient, h: dict[str, str], floor: Floor, **body: Any) -> Any:
    return client.post(API, headers=h, json={**PLANT, "floor_id": str(floor.id), **body})


def test_decor_is_a_fixture_with_a_catalog_model(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    r = make(client, h, floor1, props={"model": "plant-tall", "color": "#2f855a"})
    assert r.status_code == 201, r.text
    assert r.json()["kind"] == "decor" and r.json()["props"]["model"] == "plant-tall"
    plan = client.get(f"/api/v1/floors/{floor1.id}").json()
    assert any(x["kind"] == "decor" for x in plan["fixtures"])
    assert client.get("/api/v1/assets").json()["total"] == 0  # not an asset


def test_decor_needs_a_model_and_sane_props(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    assert make(client, h, floor1, props={}).status_code == 422
    assert make(client, h, floor1, props={"model": "../etc"}).status_code == 422
    assert make(client, h, floor1, props={"model": "Plant Tall"}).status_code == 422
    assert make(client, h, floor1, props={"model": "plant-tall", "color": "red; x"}).status_code == 422


def test_desks_and_cabinets_may_name_a_model_too(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    r = make(client, h, floor1, kind="desk", h_m=0.75, w_m=1.6, d_m=1.6, props={"model": "desk-l"})
    assert r.status_code == 201, r.text
    assert make(client, h, floor1, kind="cabinet", props={"model": "bad model"}).status_code == 422
    assert make(client, h, floor1, kind="desk", props={}).status_code == 201  # plain desks stay as they were


def test_update_keeps_decor_valid(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db)
    x = make(client, h, floor1).json()
    url = f"{API}/{x['id']}"
    bad = client.patch(url, headers=h, json={"version": x["version"], "props": {"color": "#ffffff"}})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "DECOR_NEEDS_MODEL"
    ok = client.patch(
        url, headers=h, json={"version": x["version"], "props": {"model": "sofa", "color": "#ffffff"}}
    )
    assert ok.status_code == 200, ok.text
    wall = make(client, h, floor1, kind="wall", props={}).json()
    turned = client.patch(
        f"{API}/{wall['id']}", headers=h, json={"version": wall["version"], "kind": "decor"}
    )
    assert turned.status_code == 422  # a decor without a model would draw nothing
