"""SPEC §44 bulk templates: download → fill in → upload → preview (no bad headers, sample skipped) → save."""

import io
from typing import Any

import openpyxl  # type: ignore[import-untyped]
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.api.test_assets import signed_in

API = "/api/v1/bulk"


def template(client: TestClient, kind: str) -> openpyxl.Workbook:
    r = client.get(f"{API}/{kind}/template")
    assert r.status_code == 200, r.text
    assert r.headers["content-disposition"].endswith(f'template-{kind}.xlsx"')
    return openpyxl.load_workbook(io.BytesIO(r.content))


def filled(wb: openpyxl.Workbook, rows: list[dict[str, Any]]) -> bytes:
    """The template with rows typed under its own headers (the sample row left in place)."""
    ws = wb["ข้อมูล"]
    heads = [str(c.value).removesuffix(" *") for c in ws[1]]
    for row in rows:
        ws.append([row.get(h) for h in heads])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def upload(client: TestClient, h: dict[str, str], kind: str, data: bytes, commit: bool = False) -> Any:
    return client.post(f"{API}/{kind}", params={"commit": commit}, headers=h, content=data)


def test_sites_round_trip(client: TestClient, db: Session) -> None:
    from app.models import Site

    h = signed_in(client, db, "it_system")
    data = filled(template(client, "sites"), [
        {"รหัสไซต์": "ry-02", "ชื่อไซต์": "ไซต์ระยอง 2", "ประเภท": "โกดัง", "รหัสจังหวัด": 21, "ละติจูด": 12.7,
         "ลองจิจูด": 101.3, "เบอร์ผู้ติดต่อ": "0812345678"},
        {"รหัสไซต์": "BAD CODE", "ชื่อไซต์": "x", "ประเภท": "สำนักงานใหญ่"},
        {"รหัสไซต์": "RY-02", "ชื่อไซต์": "ซ้ำ"},
    ])  # fmt: skip
    rep = upload(client, h, "sites", data).json()
    assert rep["unknown_headers"] == [] and rep["missing"] == []
    assert [x["status"] for x in rep["rows"]] == ["new", "error", "error"]
    assert any("สำนักงานใหญ่" in p for p in rep["rows"][1]["problems"])  # head office is one, never imported
    assert rep["rows"][2]["problems"] == ["ซ้ำกับแถว 3 ในไฟล์"]
    assert upload(client, h, "sites", data, commit=True).json()["created"] == 1
    s = db.scalars(select(Site).where(Site.code == "RY-02")).one()
    assert (s.kind, s.province_code, s.contact_phone) == ("warehouse", "21", "0812345678")
    assert upload(client, h, "sites", data).json()["rows"][0]["status"] == "exists"
    from tests.api.test_auth import login
    from tests.factories import make_user

    make_user(db, username="sup", role="it_support")  # may add licences, not sites
    login(client, "sup")
    assert client.get(f"{API}/sites/template").status_code == 403


XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
