"""PDF reports (P6.9, SPEC §16.9): Thai text in IBM Plex Sans Thai, the same header block as Excel, audited.

The PDF is built from escaped HTML; the renderer loads nothing but the bundled fonts (no network, no files).
"""

from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog
from app.services import pdf
from app.services.reports import Report
from tests.api.test_checks import API, signed_in
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets

REP = Report(
    kind="assets",
    title="ทะเบียนอุปกรณ์",
    head=["ชื่อ", "ซื้อเมื่อ", "หมายเหตุ"],
    rows=[["PC <script>alert(1)</script>", date(2026, 1, 31), "ห้อง & ชั้น 1"], ["UPS", None, 3]],
    filters=["ชั้น: ชั้น 1"],
)


def test_the_page_is_escaped_html_with_the_header_block_and_thai_dates() -> None:
    html = pdf.report_html(REP, "สมชาย", datetime(2026, 11, 13, 3, 30, tzinfo=UTC))
    assert "<script>" not in html and "&lt;script&gt;" in html
    assert "ห้อง &amp; ชั้น 1" in html
    assert "31/01/2569" in html  # Thai (Buddhist era) date
    assert "13/11/2569 10:30" in html  # issued at, Bangkok time
    assert "ทะเบียนอุปกรณ์" in html and "ตัวกรอง: ชั้น: ชั้น 1" in html and "ผู้ออก: สมชาย" in html
    assert "<thead>" in html  # repeated on every page


def test_a_report_renders_to_a_pdf_with_the_bundled_thai_and_latin_fonts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loaded: list[str] = []
    real = pdf.fetch

    def spy(url: str) -> object:
        loaded.append(url)
        return real(url)

    monkeypatch.setattr(pdf, "fetch", spy)
    data = pdf.render(REP, "สมชาย", datetime(2026, 11, 13, tzinfo=UTC))
    assert data.startswith(b"%PDF")
    assert any("thai-400" in u for u in loaded) and any("latin-400" in u for u in loaded)


def test_the_renderer_loads_only_the_bundled_fonts() -> None:
    with pytest.raises(ValueError):
        pdf.fetch("https://example.com/x.css")
    with pytest.raises(ValueError):
        pdf.fetch("file:///etc/passwd")
    with pytest.raises(ValueError):
        pdf.fetch(pdf.FONT_URLS[0].rsplit("/", 1)[0] + "/..%2F..%2F..%2Fpyproject.toml")
    spaced = pdf.FONT_URLS[0]  # the project folder has a space: the URL carries %20
    assert pdf.fetch(spaced.replace(" ", "%20")).status == 200
    font = pdf.fetch(pdf.FONT_URLS[0])
    assert font.status == 200 and len(font.read()) > 1000


def test_pdf_download_is_audited_and_the_full_export_stays_excel_only(
    client: TestClient, db: Session
) -> None:
    seed_floor1(db)
    seed_floor1_assets(db)
    signed_in(client, db, "it_operator")
    r = client.get(f"{API}/reports/by_status", params={"format": "pdf"})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/pdf"
    assert r.content.startswith(b"%PDF")
    assert ".pdf" in r.headers["content-disposition"]
    log = db.scalars(select(AuditLog).where(AuditLog.action == "report_export")).one()
    assert log.diff and log.diff["format"] == "pdf"
    signed_in(client, db, "admin", "admin1")
    full = client.get(f"{API}/reports/full", params={"format": "pdf"})
    assert full.status_code == 422 and full.json()["error"]["code"] == "XLSX_ONLY"
