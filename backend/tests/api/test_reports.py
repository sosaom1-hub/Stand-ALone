"""GET /reports/{kind} (SPEC §16.9): xlsx + csv + pdf, header block, filters, audit, row cap."""

import csv
import io
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from openpyxl import load_workbook  # type: ignore[import-untyped]
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import Alert, AuditLog
from tests.api.test_checks import API, asset, signed_in
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets


def get(client: TestClient, kind: str, **params: Any) -> Any:
    return client.get(f"{API}/reports/{kind}", params=params)


def sheet(r: Any) -> list[list[Any]]:
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    wb = load_workbook(io.BytesIO(r.content))
    ws = wb.active
    return [list(row) for row in ws.iter_rows(values_only=True)]


def table(rows: list[list[Any]]) -> tuple[list[Any], list[list[Any]]]:
    """Split off the header block: the table starts at the first row whose first cell is bold-ish 'header'."""
    i = next(i for i, r in enumerate(rows) if r and r[0] == "#")
    return rows[i], rows[i + 1 :]


def test_asset_register_xlsx_has_header_block_frozen_header_and_real_dates(
    client: TestClient, db: Session
) -> None:
    h = signed_in(client, db)
    asset(client, h, name="Core <SW>", asset_code="IT2566-01-0001", warranty_end="2027-03-31")
    asset(client, h, name="=cmd|' /C calc'!A0", type_code="pc")  # a formula in a name stays text
    r = get(client, "assets", format="xlsx", type="switch")
    rows = sheet(r)
    assert rows[0][0] == "ทะเบียนทรัพย์สิน"
    flat = " ".join(str(c) for row in rows[:6] for c in row if c)
    assert "My Company · IT" in flat and "ประเภท: สวิตช์" in flat and "ผู้ออก:" in flat
    head, body = table(rows)
    assert "ชื่อ" in head and "ประกันถึง" in head
    assert [b[head.index("ชื่อ")] for b in body] == ["Core <SW>"]
    w = body[0][head.index("ประกันถึง")]
    assert isinstance(w, datetime) and w.date() == date(2027, 3, 31)  # a real date, not text
    wb = load_workbook(io.BytesIO(r.content))
    ws = wb.active
    assert ws.freeze_panes is not None and ws.freeze_panes.startswith("A")
    assert r.headers["content-disposition"].startswith('attachment; filename="itops-assets-')


def test_csv_is_utf8_with_bom_and_formula_safe(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    asset(client, h, name="=1+1", type_code="pc")
    r = get(client, "assets", format="csv")
    assert r.status_code == 200
    assert r.content.startswith(b"\xef\xbb\xbf")
    rows = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
    i = rows[0].index("ชื่อ")
    assert rows[1][i] == "'=1+1"


def test_selected_rows_and_chosen_columns(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, name="A")
    asset(client, h, name="B")
    head, body = table(sheet(get(client, "assets", format="xlsx", ids=a["id"], cols="name,ip_address")))
    assert head == ["#", "ชื่อ", "IP"]
    assert [b[1] for b in body] == ["A"]


def test_register_can_carry_every_table_column_including_tax_invoice(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, name="A", invoice_no="INV-0042", invoice_date="2023-10-30", hostname="pc-a")
    cols = "name,hostname,invoice_no,invoice_date"
    head, body = table(sheet(get(client, "assets", format="xlsx", ids=a["id"], cols=cols)))
    assert head == ["#", "ชื่อ", "ชื่อเครื่อง", "อ้างอิงใบกำกับภาษี", "วันที่ใบกำกับภาษี"]
    assert body[0][1:4] == ["A", "pc-a", "INV-0042"]
    assert body[0][4].date() == date(2023, 10, 30)  # a real date cell, not text


FULL_SHEETS = [
    "สรุป",
    "อุปกรณ์",
    "ประวัติอุปกรณ์",
    "ประวัติทุกรายการ",
    "บันทึกระบบ",
    "คอมเมนต์",
    "แจ้งเตือน",
]


def book_of(r: Any) -> Any:
    assert r.status_code == 200, r.text
    return load_workbook(io.BytesIO(r.content))


def test_full_database_export_has_every_asset_field_and_every_log(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, role="admin")
    a = asset(client, h, name="A", invoice_no="INV-0042", invoice_date="2023-10-30", hostname="pc-a")
    gone = asset(client, h, name="Gone")
    client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": 1, "model": "M2"})
    r = client.request(
        "DELETE", f"{API}/assets/{gone['id']}", headers=h, json={"version": 1, "reason": "ขายแล้ว"}
    )
    assert r.status_code == 204, r.text
    client.post(f"{API}/assets/{a['id']}/comments", headers=h, json={"body": "ตรวจแล้ว"})
    db.execute(text('UPDATE assets SET extra = \'{"cpu": "I7"}\' WHERE id = :i'), {"i": a["id"]})
    db.commit()

    r = get(client, "full", format="xlsx")
    assert (
        r.headers["content-disposition"].endswith('.xlsx"')
        and "itops-full-" in r.headers["content-disposition"]
    )
    wb = book_of(r)
    assert wb.sheetnames == FULL_SHEETS

    head, body = table([list(x) for x in wb["อุปกรณ์"].iter_rows(values_only=True)])
    for col in ("ชื่อ", "อ้างอิงใบกำกับภาษี", "วันที่ใบกำกับภาษี", "ชื่อเครื่อง", "ลบเมื่อ", "เหตุผลที่ลบ", "รหัสระบบ", "cpu"):
        assert col in head, col
    by_name = {row[head.index("ชื่อ")]: row for row in body}
    assert set(by_name) == {"A", "Gone"}  # deleted assets are in the database too
    assert by_name["A"][head.index("อ้างอิงใบกำกับภาษี")] == "INV-0042"
    assert by_name["A"][head.index("cpu")] == "I7"  # extra fields from the register get their own column
    assert by_name["Gone"][head.index("เหตุผลที่ลบ")] == "ขายแล้ว"

    hist_head, hist = table([list(x) for x in wb["ประวัติอุปกรณ์"].iter_rows(values_only=True)])
    kinds = [row[hist_head.index("เหตุการณ์")] for row in hist]
    assert {"เพิ่มอุปกรณ์", "แก้ไขข้อมูล", "ลบ"} <= set(kinds)
    _, revs = table([list(x) for x in wb["ประวัติทุกรายการ"].iter_rows(values_only=True)])
    assert len(revs) >= 3
    _, audit_rows = table([list(x) for x in wb["บันทึกระบบ"].iter_rows(values_only=True)])
    assert audit_rows  # logins and writes
    _, comments = table([list(x) for x in wb["คอมเมนต์"].iter_rows(values_only=True)])
    assert [c[4] for c in comments] == ["ตรวจแล้ว"]  # "#", เวลา, ผู้เขียน, อุปกรณ์, ข้อความ

    summary = [list(x) for x in wb["สรุป"].iter_rows(values_only=True)]
    assert ["อุปกรณ์", 2] in [x[1:3] for x in summary]  # after the "#" column

    logged = db.scalars(select(AuditLog).where(AuditLog.action == "report_export")).all()
    assert logged[-1].diff is not None and logged[-1].diff["kind"] == "full"


def test_full_database_export_is_admin_only_and_excel_only(client: TestClient, db: Session) -> None:
    signed_in(client, db, role="it_system")
    assert get(client, "full", format="xlsx").status_code == 403
    client.cookies.clear()
    signed_in(client, db, role="admin", username="boss")
    r = get(client, "full", format="csv")
    assert r.status_code == 422 and r.json()["error"]["code"] == "XLSX_ONLY"


def test_summaries_by_location_and_by_status(client: TestClient, db: Session) -> None:
    seed_floor1(db)
    seed_floor1_assets(db)
    signed_in(client, db)
    head, body = table(sheet(get(client, "by_location", format="xlsx")))
    assert head[:4] == ["#", "ชั้น", "ห้อง", "ประเภท"]
    assert sum(b[head.index("จำนวน")] for b in body) == 11
    head, body = table(sheet(get(client, "by_status", format="xlsx")))
    s = client.get(f"{API}/dashboard/summary").json()
    assert sum(b[head.index("รวม")] for b in body) == s["totals"]["assets"]  # same numbers as the dashboard


def test_warranty_window(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    asset(client, h, name="soon", warranty_end=(date.today() + timedelta(days=20)).isoformat())
    asset(client, h, name="later", warranty_end=(date.today() + timedelta(days=50)).isoformat())
    asset(client, h, name="past", warranty_end=(date.today() - timedelta(days=5)).isoformat())
    names = lambda d: [b[1] for b in table(sheet(get(client, "warranty", format="xlsx", days=d)))[1]]  # noqa: E731
    assert names(30) == ["soon"]
    assert names(60) == ["soon", "later"]
    assert get(client, "warranty", format="xlsx", days=45).status_code == 422


def test_not_asset_changes_and_alerts(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = asset(client, h, name="loan", is_asset=False)
    client.patch(f"{API}/assets/{a['id']}", headers=h, json={"version": a["version"], "vendor": "HP"})
    db.add(
        Alert(
            asset_id=uuid.UUID(a["id"]),
            severity="down",
            title="loan ไม่ตอบสนอง",
            detail="x",
            dedup_key="k",
            opened_at=datetime.now(UTC),
        )
    )
    db.commit()
    assert [b[1] for b in table(sheet(get(client, "not_asset", format="xlsx")))[1]] == ["loan"]
    today = date.today().isoformat()
    head, body = table(sheet(get(client, "changes", format="xlsx", date_from=today, date_to=today)))
    kinds = [b[head.index("เหตุการณ์")] for b in body]
    assert "แก้ไขข้อมูล" in kinds and "เพิ่มอุปกรณ์" in kinds
    upd = body[kinds.index("แก้ไขข้อมูล")]
    assert "HP" in str(upd[head.index("หลัง")])
    head, body = table(sheet(get(client, "alerts", format="xlsx", date_from=today, date_to=today)))
    assert [b[head.index("หัวข้อ")] for b in body] == ["loan ไม่ตอบสนอง"]
    assert (
        get(client, "changes", format="xlsx", date_from="2026-12-01", date_to="2026-01-01").status_code == 422
    )


def test_every_export_is_audited(client: TestClient, db: Session) -> None:
    signed_in(client, db, "it_operator")  # report.export: every role
    assert get(client, "by_status", format="csv").status_code == 200
    log = db.scalars(select(AuditLog).where(AuditLog.action == "report_export")).one()
    assert log.diff and log.diff["kind"] == "by_status" and log.diff["format"] == "csv"
    assert get(client, "nope", format="csv").status_code == 404
    assert get(client, "assets", format="docx").status_code == 422


def test_more_than_5000_rows_asks_to_filter(client: TestClient, db: Session) -> None:
    from sqlalchemy import insert

    from app.models import Asset

    signed_in(client, db)
    db.execute(
        insert(Asset),
        [
            {
                "id": uuid.uuid4(),
                "name": f"n{i}",
                "type_code": "pc",
                "lifecycle": "in_use",
                "is_asset": True,
                "extra": {},
            }
            for i in range(5001)
        ],
    )
    db.commit()
    r = get(client, "assets", format="csv")
    assert r.status_code == 422 and r.json()["error"]["code"] == "TOO_MANY_ROWS"
    assert get(client, "assets", format="csv", type="pc", q="n49").status_code == 200


def test_5000_rows_of_xlsx_within_10_seconds(client: TestClient, db: Session) -> None:
    import time

    from sqlalchemy import insert

    from app.models import Asset

    signed_in(client, db)
    db.execute(
        insert(Asset),
        [
            {
                "id": uuid.uuid4(),
                "name": f"เครื่อง {i}",
                "type_code": "pc",
                "lifecycle": "in_use",
                "is_asset": True,
                "extra": {},
                "warranty_end": date(2027, 1, 1),
            }
            for i in range(5000)
        ],
    )
    db.commit()
    t = time.perf_counter()
    rows = sheet(get(client, "assets", format="xlsx"))
    assert len(table(rows)[1]) == 5000
    assert time.perf_counter() - t < 10
