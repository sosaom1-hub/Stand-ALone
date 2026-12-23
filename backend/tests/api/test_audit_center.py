"""SPEC §45: one timeline of audit_log + revisions, filtered and paged, for admin and IT System only."""

import io
from typing import Any

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog
from tests.api.test_checks import asset, signed_in

API = "/api/v1/audit"


def seeded(client: TestClient, db: Session) -> dict[str, str]:
    h = signed_in(client, db, "admin")
    body = {"code": "S-777", "name": "ไซต์มานี", "contact_name": "Clerk", "contact_phone": "02-555-0000"}
    e = client.post("/api/v1/sites", headers=h, json=body).json()
    r = client.patch(
        f"/api/v1/sites/{e['id']}",
        headers=h,
        json={"version": e["version"], "contact_name": "Lead", "contact_phone": "02-555-9999"},
    )
    assert r.status_code == 200, r.text
    asset(client, h, name="Core Switch A")
    return h


def get(client: TestClient, h: dict[str, str], **q: Any) -> dict[str, Any]:
    r = client.get(API, headers=h, params=q)
    assert r.status_code == 200, r.text
    return dict(r.json())


@pytest.mark.parametrize(
    ("role", "code"), [("admin", 200), ("it_system", 200), ("it_support", 403), ("it_operator", 403)]
)
def test_only_admin_and_it_system(client: TestClient, db: Session, role: str, code: int) -> None:
    h = signed_in(client, db, role, username=f"u-{role}")
    assert client.get(API, headers=h).status_code == code
    assert client.get(f"{API}/options", headers=h).status_code == code
    assert client.get(f"{API}/export", headers=h).status_code == code


def test_one_timeline_of_both_logs_newest_first_with_before_and_after(
    client: TestClient, db: Session
) -> None:
    h = seeded(client, db)
    page = get(client, h)
    mods = [i["module"] for i in page["items"]]
    assert "sites" in mods and "assets" in mods
    assert [i["source"] for i in page["items"] if i["module"] == "assets"] == ["revision"]  # no double line
    ats = [i["at"] for i in page["items"]]
    assert ats == sorted(ats, reverse=True)
    edit = next(i for i in page["items"] if i["action"] == "site_update")
    ch = {c["field"]: c for c in edit["changes"]}
    assert ch["contact_name"]["before"] == "Clerk" and ch["contact_name"]["after"] == "Lead"
    assert "02-555" not in str(page)  # sealed: never the value
    assert edit["target"].startswith("S-777") and edit["user_name"]


def test_filters_and_paging(client: TestClient, db: Session) -> None:
    h = seeded(client, db)
    everything = get(client, h)
    assert {i["module"] for i in get(client, h, module="sites")["items"]} == {"sites"}
    assert {i["action"] for i in get(client, h, action="site_update")["items"]} == {"site_update"}
    found = get(client, h, q="S-777")
    assert found["total"] >= 2 and all(i["module"] == "sites" for i in found["items"])
    assert get(client, h, q="Core Switch")["items"][0]["module"] == "assets"
    assert get(client, h, **{"from": "2099-01-01"})["total"] == 0
    me = everything["items"][0]["user_id"]
    assert get(client, h, user=me)["total"] == everything["total"]
    one = get(client, h, page_size=1)
    assert len(one["items"]) == 1 and one["total"] == everything["total"] > 1
    second = get(client, h, page_size=1, page=2)["items"][0]
    assert (second["source"], second["id"]) != (one["items"][0]["source"], one["items"][0]["id"])
    opts = client.get(f"{API}/options", headers=h).json()
    assert "sites" in opts["modules"] and "site_update" in opts["actions"] and opts["users"]


def test_export_is_excel_of_the_filtered_view_and_is_itself_audited(client: TestClient, db: Session) -> None:
    h = seeded(client, db)
    r = client.get(f"{API}/export", headers=h, params={"module": "sites"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/vnd.openxmlformats")
    row = db.scalars(
        select(AuditLog).where(AuditLog.action == "report_export").order_by(AuditLog.id.desc())
    ).first()
    assert row is not None and row.diff is not None and row.diff["kind"] == "audit" and row.diff["rows"] >= 2


def test_unnamed_targets_read_as_a_device_on_its_floor_or_the_plan_s_floor(
    client: TestClient, db: Session
) -> None:
    """q-audit-polish: a placement shows "<device> · <floor / room>", a plan image its floor."""
    from app.models import Floor
    from app.services import plan_images
    from tests.api.test_plan_images import png
    from tests.seeds.floor1 import seed_floor1, seed_floor1_assets

    seed_floor1(db)
    seed_floor1_assets(db)
    h = signed_in(client, db, "admin")
    floor = db.scalars(select(Floor).where(Floor.level == 1)).one()
    me = db.scalars(select(AuditLog.user_id).where(AuditLog.action == "login")).first()
    from app.models import User

    plan_images.upload(db, floor.id, png(40, 20), "image/png", "plan.png", db.get(User, me))
    placed = get(client, h, module="asset_placements", page_size=5)["items"]
    assert placed and all(" · " in i["target"] and floor.name in i["target"] for i in placed)
    img = get(client, h, module="floor_plan_images")["items"][0]
    assert img["target"] == floor.name


def test_rows_are_readable_fields_with_names_not_ids_or_bookkeeping(client: TestClient, db: Session) -> None:
    """q-audit-readable: a whole-object create opens into fields, ids read as names, no bookkeeping."""
    h = signed_in(client, db, "admin")
    s = client.post("/api/v1/sites", headers=h, json={"code": "S-RD1", "name": "ไซต์ทดสอบ"})
    assert s.status_code == 201, s.text
    asset(client, h, name="Edge AP", site_id=s.json()["id"])
    items = get(client, h)["items"]
    site = next(i for i in items if i["action"] == "site_create")
    fields = {c["field"]: c["after"] for c in site["changes"]}
    assert fields["code"] == "S-RD1" and fields["name"] == "ไซต์ทดสอบ" and "after" not in fields
    assert "address" not in fields and "closed_on" not in fields  # empty on both sides
    made = next(i for i in items if i["module"] == "assets" and i["action"] == "create")
    got = {c["field"]: c["after"] for c in made["changes"]}
    assert got["site_id"] == "S-RD1 · ไซต์ทดสอบ"
    assert got["type_code"] not in ("switch", None)  # the type's Thai name
    for hidden in ("id", "created_by_id", "updated_by_id", "created_at", "updated_at", "version", "extra"):
        assert hidden not in got


def test_export_reads_like_the_page_one_row_per_changed_field(client: TestClient, db: Session) -> None:
    """q-audit-export-th: Thai labels, names not ids, Thai values, sealed masked, no bookkeeping."""
    h = seeded(client, db)
    s = client.post("/api/v1/sites", headers=h, json={"code": "S-EX1", "name": "ไซต์ส่งออก"}).json()
    asset(client, h, name="Edge AP", site_id=s["id"], is_asset=True)
    r = client.get(f"{API}/export", headers=h)
    assert r.status_code == 200, r.text
    ws = load_workbook(io.BytesIO(r.content)).active
    rows = list(ws.iter_rows(values_only=True))
    top = next(i for i, x in enumerate(rows) if x[0] == "#")
    assert rows[top][1:] == ("เวลา", "ผู้ใช้", "โมดูล", "การกระทำ", "เป้าหมาย", "ฟิลด์", "ก่อน", "หลัง")
    body = [x[1:] for x in rows[top + 1 :]]
    pos = next(x for x in body if x[6:] == ("Clerk", "Lead"))
    assert "S-777" in str(pos[4])
    made = [x for x in body if x[2] == "ทรัพย์สิน" and x[3] == "สร้าง" and "Edge AP" in str(x[4])]
    fields = {x[5]: x[7] for x in made}
    assert fields["ไซต์"] == "S-EX1 · ไซต์ส่งออก" and fields["เป็นทรัพย์สิน"] == "ใช่"
    assert fields["ประเภท"] != "switch"
    assert not {"id", "version", "created_at", "created_by_id"} & {x[5] for x in body}
    assert "02-555" not in str(body)
