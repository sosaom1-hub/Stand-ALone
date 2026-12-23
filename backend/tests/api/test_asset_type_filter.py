"""q-asset-type-filter: GET /assets and its export take several types at once (?type=a,b)."""

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.api.test_assets import create, signed_in


def test_several_types_filter_the_list_and_the_export(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    for i, t in enumerate(["switch", "pc", "pc", "monitor"]):
        create(client, h, name=f"{t} {i}", type_code=t, asset_code=f"EQ2311-10-01{i}", serial_no=f"SN-T{i}")

    def names(query: str) -> list[str]:
        r = client.get(f"/api/v1/assets?{query}")
        assert r.status_code == 200, r.text
        return sorted(x["name"] for x in r.json()["items"])

    assert names("type=pc,switch") == ["pc 1", "pc 2", "switch 0"]
    assert names("type=pc") == ["pc 1", "pc 2"]  # one type as before
    assert names("type=pc,,nothing") == ["pc 1", "pc 2"]  # blanks and unknown codes match nothing
    assert len(names("")) == 4
    r = client.get("/api/v1/reports/assets", params={"format": "csv", "type": "monitor,switch"})
    assert r.status_code == 200, r.text
    body = r.content.decode("utf-8-sig")
    assert "monitor 3" in body and "switch 0" in body and "pc 1" not in body
