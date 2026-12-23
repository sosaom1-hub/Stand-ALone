"""Task 17 (SPEC §9, §13): QR labels and the phone page they open.

A label's QR holds `<this site>/a/<asset code>` (or the id when there is no code). Scanning it opens the
device on a phone: `GET /assets/lookup/{key}` says what it is and where. Labels: an A4 PDF of 21 stickers.
"""

import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Asset, AuditLog, Floor
from app.services import labels
from tests.api.test_checks import API, signed_in
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets


def _seed(db: Session) -> None:
    seed_floor1(db)
    seed_floor1_assets(db)


def test_a_code_or_an_id_finds_the_device_and_where_it_is(client: TestClient, db: Session) -> None:
    _seed(db)
    signed_in(client, db, "it_operator")  # anyone signed in may look
    sw = db.scalars(select(Asset).where(Asset.name == "Cisco Switch #1")).one()
    sw.asset_code = "NW-SW-01"
    db.commit()
    for key in ("NW-SW-01", "nw-sw-01", str(sw.id)):
        r = client.get(f"{API}/assets/lookup/{key}")
        assert r.status_code == 200, key
        hit = r.json()
        assert hit["id"] == str(sw.id) and hit["name"] == "Cisco Switch #1"
        assert hit["floor_level"] == 1 and hit["room_name"] == "ห้องระบบไฟ"  # in the rack's room
    assert client.get(f"{API}/assets/lookup/NOPE-404").status_code == 404


def test_lookup_needs_a_session(client: TestClient, db: Session) -> None:
    assert client.get(f"{API}/assets/lookup/anything").status_code == 401


def test_the_qr_holds_the_phone_address_of_the_device() -> None:
    a = Asset(id=uuid.uuid4(), name="PC", type_code="pc", asset_code="IT 01/ก")
    assert (
        labels.phone_url("https://itops.example.com", a) == "https://itops.example.com/a/IT%2001%2F%E0%B8%81"
    )
    b = Asset(id=uuid.UUID(int=7), name="PC", type_code="pc", asset_code=None)
    assert labels.phone_url("http://localhost:5173/", b) == f"http://localhost:5173/a/{b.id}"


def test_the_sheet_is_escaped_html_with_a_qr_per_label() -> None:
    a = Asset(id=uuid.uuid4(), name="PC <b>บัญชี</b>", type_code="pc", asset_code="IT-01")
    page = labels.sheet_html([a, a], {"pc": "คอมพิวเตอร์"}, "https://x")
    assert page.count('class="label"') == 2
    assert page.count("<svg") == 2 and "viewBox" in page  # scalable QR
    assert "&lt;b&gt;บัญชี&lt;/b&gt;" in page and "<b>บัญชี</b>" not in page
    assert "IT-01" in page and "คอมพิวเตอร์" in page


def test_labels_pdf_for_editors_only_and_audited(client: TestClient, db: Session) -> None:
    _seed(db)
    ids = [str(a.id) for a in db.scalars(select(Asset).limit(3))]
    signed_in(client, db, "it_operator", "op1")
    assert client.get(f"{API}/labels", params={"ids": ",".join(ids)}).status_code == 403
    signed_in(client, db, "it_support", "sup1")
    r = client.get(f"{API}/labels", params={"ids": ",".join(ids)})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/pdf" and r.content.startswith(b"%PDF")
    assert "itops-labels-" in r.headers["content-disposition"]
    log = db.scalars(select(AuditLog).where(AuditLog.action == "labels_print")).one()
    assert log.diff == {"count": 3}
    assert client.get(f"{API}/labels", params={"ids": ""}).status_code == 422
    assert client.get(f"{API}/labels", params={"ids": "not-a-uuid"}).status_code == 422
    too_many = ",".join(str(uuid.uuid4()) for _ in range(labels.MAX_LABELS + 1))
    assert client.get(f"{API}/labels", params={"ids": too_many}).status_code == 422


def test_deleted_or_unknown_ids_are_left_out(client: TestClient, db: Session) -> None:
    _seed(db)
    a = db.scalars(select(Asset).limit(1)).one()
    a.deleted_at = datetime.now(UTC)
    db.commit()
    signed_in(client, db)
    assert client.get(f"{API}/labels", params={"ids": f"{a.id},{uuid.uuid4()}"}).status_code == 404
    assert db.scalars(select(Floor)).first() is not None
