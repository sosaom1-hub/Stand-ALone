"""SPEC §38.4 (ST.4): a transfer slip moves devices between sites; a rack takes what is in it."""

import uuid
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import Asset, AssetEvent, AssetPlacement, Floor, User
from app.models.site import HQ_ID
from app.services import site_transfers
from tests.api.test_placement import RACK, by_name, floor1, new_asset, signed_in
from tests.api.test_sites import add_site

__all__ = ["floor1"]  # the fixture, used by name
NOW = datetime(2026, 11, 25, 3, 0, tzinfo=UTC)  # 2569 in the Buddhist calendar


def me(db: Session) -> User:
    return db.scalars(select(User).where(User.username == "somchai")).one()


def test_a_rack_moves_with_what_is_in_it_unplaced_at_the_new_site(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db)
    s = uuid.UUID(add_site(client, h)["id"])
    rack = by_name(db, RACK)
    inside = list(db.scalars(select(AssetPlacement.asset_id).where(AssetPlacement.container_id == rack.id)))
    assert inside  # the seed's switches and UPS
    body = {
        "from_site_id": HQ_ID,
        "to_site_id": s,
        "asset_ids": [rack.id],
        "reason": "ย้ายไปไซต์",
        "sender": "A",
    }
    t = site_transfers.create(db, me(db), body, now=NOW)
    assert t.no == "TR-2569-0001"
    db.expire_all()
    assert rack.site_id == s and db.get(AssetPlacement, rack.id) is None  # the old floor was head office's
    for i in inside:
        p = db.get(AssetPlacement, i)
        assert p is not None and p.container_id == rack.id  # still in the rack
    rows = site_transfers.items(db, t.id)
    assert {r.asset_id for r in rows} == {rack.id, *inside}
    assert next(r for r in rows if r.asset_id == rack.id).from_label == floor1.name
    ev = db.scalars(
        select(AssetEvent).where(AssetEvent.kind == "site_transferred", AssetEvent.asset_id == rack.id)
    ).one()
    assert ev.before == {"site": "Head office"} and ev.after == {
        "site": "ไซต์ระยอง",
        "transfer_no": "TR-2569-0001",
    }

    pc = new_asset(client, h, name="PC", type_code="pc")
    t2 = site_transfers.create(
        db, me(db), {"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": [pc["id"]]}, now=NOW
    )
    assert t2.no == "TR-2569-0002"


def test_what_a_slip_refuses(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = uuid.UUID(add_site(client, h)["id"])
    pc = uuid.UUID(new_asset(client, h, name="PC", type_code="pc")["id"])
    cases = (
        ({"from_site_id": HQ_ID, "to_site_id": HQ_ID, "asset_ids": [pc]}, "SAME_SITE"),
        ({"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": []}, "NO_ASSETS"),
        ({"from_site_id": s, "to_site_id": HQ_ID, "asset_ids": [pc]}, "OTHER_SITE"),  # it is not there
        ({"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": [uuid.uuid4()]}, "UNKNOWN_ASSET"),
    )
    for body, code in cases:
        with pytest.raises(ApiError) as e:
            site_transfers.create(db, me(db), body, now=NOW)
        assert e.value.code == code


def test_cancel_sends_them_back_only_while_nothing_moved_on(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = uuid.UUID(add_site(client, h)["id"])
    s2 = uuid.UUID(add_site(client, h, code="cm01", name="ไซต์เชียงใหม่", province_code="50")["id"])
    a, b = (uuid.UUID(new_asset(client, h, name=n, type_code="pc")["id"]) for n in ("PC1", "PC2"))
    t = site_transfers.create(db, me(db), {"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": [a]}, now=NOW)
    site_transfers.cancel(db, me(db), t.id, "โอนผิด")
    db.expire_all()
    assert db.get(Asset, a).site_id == HQ_ID and t.cancelled_at is not None  # type: ignore[union-attr]
    with pytest.raises(ApiError) as e:
        site_transfers.cancel(db, me(db), t.id, "อีกครั้ง")
    assert e.value.code == "ALREADY_CANCELLED"
    # moved on to a third site: the first slip can no longer be undone
    t1 = site_transfers.create(
        db, me(db), {"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": [b]}, now=NOW
    )
    site_transfers.create(db, me(db), {"from_site_id": s, "to_site_id": s2, "asset_ids": [b]})
    with pytest.raises(ApiError) as e:
        site_transfers.cancel(db, me(db), t1.id, "โอนผิด")
    assert e.value.code == "TRANSFER_MOVED_ON"


def test_the_slip_lists_the_devices_with_two_signature_boxes(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    s = uuid.UUID(add_site(client, h)["id"])
    pc = uuid.UUID(new_asset(client, h, name="PC <b>", type_code="pc", serial_no="SN-9")["id"])
    body = {"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": [pc], "sender": "นายส่ง", "receiver": "นายรับ"}
    t = site_transfers.create(db, me(db), body, now=NOW)
    page = site_transfers.slip_html(db, t)
    assert t.no in page and "PC &lt;b&gt;" in page and "SN-9" in page  # escaped
    assert "( นายส่ง )" in page and "( นายรับ )" in page and "ยกเลิกแล้ว" not in page
    r = client.get(f"/api/v1/site-transfers/{t.id}/slip.pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    site_transfers.cancel(db, me(db), t.id, "โอนผิด")
    assert "ยกเลิกแล้ว" in site_transfers.slip_html(db, t)


def test_a_rack_picked_with_its_contents_still_arrives_full(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    """Review bug 1: picking the rack and what is in it on the same slip emptied the rack."""
    h = signed_in(client, db)
    s = uuid.UUID(add_site(client, h)["id"])
    rack = by_name(db, RACK)
    inside = list(db.scalars(select(AssetPlacement.asset_id).where(AssetPlacement.container_id == rack.id)))
    body = {"from_site_id": HQ_ID, "to_site_id": s, "asset_ids": [rack.id, *inside]}
    site_transfers.create(db, me(db), body, now=NOW)
    db.expire_all()
    for i in inside:
        p = db.get(AssetPlacement, i)
        assert p is not None and p.container_id == rack.id


def test_closing_with_a_move_is_one_transaction(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Review bug 2: a close that fails after "move everything" must leave the devices where they were."""
    from app.services import sites as sites_svc

    h = signed_in(client, db)
    site = add_site(client, h)
    pc = new_asset(client, h, name="PC ไซต์", type_code="pc", site_id=site["id"])

    def fail(*_: object, **__: object) -> None:
        raise ApiError(409, "BOOM", "ล้มหลังย้าย")

    monkeypatch.setattr(sites_svc, "close", fail)
    body = {
        "version": site["version"],
        "closed_on": "2026-11-25",
        "reason": "งานเสร็จ",
        "transfer_to_site_id": str(HQ_ID),
    }
    r = client.post(f"/api/v1/sites/{site['id']}/close", headers=h, json=body)
    assert r.status_code == 409
    db.expire_all()
    assert str(db.get(Asset, uuid.UUID(pc["id"])).site_id) == site["id"]  # type: ignore[union-attr]
    assert client.get("/api/v1/site-transfers").json()["items"] == []
