"""q-asset-multi-filter: GET /assets and its export take several statuses or floors at once."""

import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Asset, AssetStatus, Floor
from tests.api.test_assets import create, signed_in
from tests.seeds.floor1 import seed_floor1
from tests.seeds.floor2 import seed_floor2


def test_several_statuses_and_floors(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    seed_floor1(db)
    seed_floor2(db)
    f1, f2 = (db.scalars(select(Floor).where(Floor.level == n)).one() for n in (1, 2))
    now = datetime.now(UTC)
    for i, (st, level) in enumerate([("ok", 1), ("down", 1), ("warn", 2), (None, 2)]):
        code, sn = f"EQ2311-20-01{i}", f"SN-M{i}"
        a = create(client, h, name=f"a{i}", type_code="pc", asset_code=code, serial_no=sn)
        db.get(Asset, uuid.UUID(a["id"])).extra = {"start_floor": level}  # type: ignore[union-attr]
        if st:
            row = AssetStatus(asset_id=uuid.UUID(a["id"]), status=st, since=now, last_check_at=now, reason="")
            db.add(row)
    db.commit()

    def names(**params: str) -> list[str]:
        r = client.get("/api/v1/assets", params=params)
        assert r.status_code == 200, r.text
        return sorted(x["name"] for x in r.json()["items"])

    assert names(status="down,warn") == ["a1", "a2"]
    assert names(status="ok,unmonitored") == ["a0", "a3"]
    assert names(status="down") == ["a1"]  # one as before
    assert names(floor=f"{f1.id},{f2.id}") == ["a0", "a1", "a2", "a3"]
    assert names(floor=str(f2.id), status="warn,ok") == ["a2"]
    assert client.get("/api/v1/assets", params={"status": "ok,nope"}).status_code == 422
    assert client.get("/api/v1/assets", params={"floor": "not-a-floor"}).status_code == 422
    r = client.get("/api/v1/reports/assets", params={"format": "csv", "status": "down,warn"})
    assert r.status_code == 200, r.text
    body = r.content.decode("utf-8-sig")
    assert "a1" in body and "a2" in body and "a0" not in body
