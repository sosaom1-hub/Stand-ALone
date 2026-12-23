"""Lists that grow for ever keep a cap but say how many match: nothing is cut silently (q-employees-limit)."""

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.site import HQ_ID
from app.services import site_transfers
from tests.api.test_checks import signed_in
from tests.api.test_placement import new_asset
from tests.api.test_sites import add_site
from tests.test_site_transfers import me

API = "/api/v1"


def test_site_transfers_say_how_many_there_are(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(site_transfers, "LIST_MAX", 2)
    h = signed_in(client, db)
    s = uuid.UUID(add_site(client, h)["id"])
    for i in range(3):
        pc = new_asset(client, h, name=f"PC{i}", type_code="pc")
        site_transfers.create(db, me(db), {"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": [pc["id"]]})
    page = client.get(f"{API}/site-transfers", headers=h).json()
    assert len(page["items"]) == 2 and page["total"] == 3
