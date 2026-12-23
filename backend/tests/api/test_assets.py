from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog
from tests.api.test_auth import login
from tests.factories import make_user

SPEC_TYPES = {
    "rack",
    "mini_rack",
    "server",
    "switch",
    "router",
    "firewall",
    "storage",
    "ups",
    "fiber",
    "access_point",
    "cctv",
    "nvr",
    "pabx",
    "face_scanner",
    "door_access",
    "pc",
    "laptop",
    "monitor",
    "printer",
    "ip_phone",
    "tv_display",
    "other",
    # SPEC §16.20 — types found in the FM-IT-01-01 register
    "gpu",
    "storage_external",
    "mouse",
    "keyboard",
    "remote",
    "optical_drive",
    "microphone",
    "webcam",
    "tablet",
    "smartphone",
    "router_4g",
    "drone",
    # server room systems (SPEC §18.4, migration 0022)
    "aircon",
    "cdu",
    "dehumidifier",
    "electrical_panel",
    "fire_suppression",
    "env_sensor",  # SPEC §18.35 (0025)
}

NEW = {
    "name": "Cisco CBS350 #1",
    "type_code": "switch",
    "asset_code": "EQ2311-10-0002",
    "vendor": "Cisco",
    "model": "CBS350-48T",
    "serial_no": "PSZ2712215X",
    "ip_address": "10.10.0.2",
    "mac_address": "AA-BB-CC-DD-EE-01",
    "purchase_date": "2023-11-01",
    "warranty_end": "2026-11-01",
    "purchase_price": "45000.00",
}


def signed_in(client: TestClient, db: Session, role: str = "it_system") -> dict[str, str]:
    make_user(db, role=role)
    return {"X-CSRF-Token": login(client)}


def create(client: TestClient, h: dict[str, str], **over: Any) -> dict[str, Any]:
    r = client.post("/api/v1/assets", headers=h, json={**NEW, **over})
    assert r.status_code == 201, r.text
    return dict(r.json())


# ---- types ---------------------------------------------------------------


def test_asset_types_are_seeded(client: TestClient, db: Session) -> None:
    signed_in(client, db, "it_operator")
    r = client.get("/api/v1/asset-types")
    assert r.status_code == 200
    types = {t["code"]: t for t in r.json()}
    assert set(types) == SPEC_TYPES
    assert types["switch"]["rack_mountable"] and types["switch"]["default_u_height"] == 1
    assert types["rack"]["is_container"]
    assert types["access_point"]["monitorable"] and types["access_point"]["default_check"] == "icmp"
    assert not types["laptop"]["monitorable"]
    assert types["switch"]["name_th"]
    assert (types["switch"]["category"], types["laptop"]["category"]) == ("network", "computer")  # groups


# ---- create / read -------------------------------------------------------


def test_editor_creates_asset_and_history_is_recorded(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    assert a["version"] == 1 and a["lifecycle"] == "in_use" and a["deleted_at"] is None
    assert a["ip_address"] == "10.10.0.2"
    assert a["mac_address"] == "aa:bb:cc:dd:ee:01"  # normalised
    assert a["created_by"]["username"] == "somchai"
    ev = client.get(f"/api/v1/assets/{a['id']}/events").json()
    assert [e["kind"] for e in ev] == ["created"]
    assert ev[0]["user"]["username"] == "somchai"
    assert db.scalar(select(AuditLog).where(AuditLog.table_name == "assets", AuditLog.action == "created"))


def test_viewer_cannot_create(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_operator")
    assert client.post("/api/v1/assets", headers=h, json=NEW).status_code == 403


@pytest.mark.parametrize(
    ("field", "value", "code"),
    [
        ("type_code", "spaceship", "UNKNOWN_TYPE"),
        ("ip_address", "10.10.0.999", "VALIDATION_ERROR"),
        ("mac_address", "not-a-mac", "VALIDATION_ERROR"),
        ("name", "   ", "VALIDATION_ERROR"),
        ("purchase_price", "-1", "VALIDATION_ERROR"),
        ("warranty_end", "2020-01-01", "VALIDATION_ERROR"),  # before purchase_date
    ],
)
def test_create_validation(client: TestClient, db: Session, field: str, value: str, code: str) -> None:
    h = signed_in(client, db)
    r = client.post("/api/v1/assets", headers=h, json={**NEW, field: value})
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == code


def test_duplicate_asset_code_conflicts(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    create(client, h)
    r = client.post("/api/v1/assets", headers=h, json={**NEW, "name": "other"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "DUPLICATE_ASSET_CODE"


def test_asset_code_is_optional(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    create(client, h, asset_code=None, name="AP ใหม่ ยังไม่มีรหัส", type_code="access_point")
    create(client, h, asset_code="", name="AP อีกตัว", type_code="access_point")  # blank == none


def test_get_unknown_asset_404(client: TestClient, db: Session) -> None:
    signed_in(client, db, "it_operator")
    r = client.get("/api/v1/assets/00000000-0000-0000-0000-000000000000")
    assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"


def test_list_filters_and_search(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    create(client, h)
    create(
        client,
        h,
        asset_code="EQ-AP-1",
        name="Aruba AP กลางห้อง",
        type_code="access_point",
        ip_address="192.0.2.21",
        serial_no="CNKX1234",
    )
    create(
        client,
        h,
        asset_code="EQ-PC-1",
        name="PC เคาน์เตอร์",
        type_code="pc",
        lifecycle="spare",
        ip_address=None,
    )

    def names(qs: str) -> list[str]:
        r = client.get("/api/v1/assets" + qs)
        assert r.status_code == 200
        body = r.json()
        assert body["total"] == len(body["items"])
        return sorted(a["name"] for a in body["items"])

    assert len(names("")) == 3
    assert names("?type=access_point") == ["Aruba AP กลางห้อง"]
    assert names("?lifecycle=spare") == ["PC เคาน์เตอร์"]
    assert names("?q=aruba") == ["Aruba AP กลางห้อง"]  # case-insensitive name
    assert names("?q=cnkx") == ["Aruba AP กลางห้อง"]  # serial
    assert names("?q=192.0.2") == ["Aruba AP กลางห้อง"]  # ip prefix
    assert names("?q=EQ-PC") == ["PC เคาน์เตอร์"]  # asset code
    assert names("?q=" + "%25") == []  # LIKE wildcards are escaped


# ---- update / version ----------------------------------------------------


def test_update_with_version_and_record_diff(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    r = client.patch(
        f"/api/v1/assets/{a['id']}",
        headers=h,
        json={"version": 1, "model": "CBS350-48P", "notes": "ย้ายมาจากชั้น 2"},
    )
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["version"] == 2 and b["model"] == "CBS350-48P"
    ev = client.get(f"/api/v1/assets/{a['id']}/events").json()
    assert ev[0]["kind"] == "updated"
    assert ev[0]["before"] == {"model": "CBS350-48T", "notes": None}
    assert ev[0]["after"] == {"model": "CBS350-48P", "notes": "ย้ายมาจากชั้น 2"}


def test_tax_invoice_reference_and_date(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h, invoice_no=" INV-2566/0042 ", invoice_date="2023-10-30")
    assert (a["invoice_no"], a["invoice_date"]) == ("INV-2566/0042", "2023-10-30")
    r = client.patch(f"/api/v1/assets/{a['id']}", headers=h, json={"version": 1, "invoice_no": ""})
    assert r.status_code == 200, r.text
    assert r.json()["invoice_no"] is None  # blank means empty
    ev = client.get(f"/api/v1/assets/{a['id']}/events").json()
    assert ev[0]["before"] == {"invoice_no": "INV-2566/0042"}
    rows = client.get("/api/v1/assets", params={"sort": "-invoice_date"})
    assert rows.status_code == 200, rows.text
    assert rows.json()["items"][0]["invoice_date"] == "2023-10-30"


def test_tax_invoice_reference_has_a_length_limit(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    r = client.post("/api/v1/assets", headers=h, json={**NEW, "invoice_no": "x" * 101})
    assert r.status_code == 422


def test_lifecycle_change_is_its_own_event(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    client.patch(f"/api/v1/assets/{a['id']}", headers=h, json={"version": 1, "lifecycle": "in_repair"})
    ev = client.get(f"/api/v1/assets/{a['id']}/events").json()
    assert ev[0]["kind"] == "lifecycle_changed"
    assert ev[0]["after"] == {"lifecycle": "in_repair"}


def test_noop_update_does_not_bump_version(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    r = client.patch(f"/api/v1/assets/{a['id']}", headers=h, json={"version": 1, "model": NEW["model"]})
    assert r.json()["version"] == 1
    assert len(client.get(f"/api/v1/assets/{a['id']}/events").json()) == 1


def test_stale_version_conflicts_and_returns_current(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    client.patch(f"/api/v1/assets/{a['id']}", headers=h, json={"version": 1, "model": "A"})
    r = client.patch(f"/api/v1/assets/{a['id']}", headers=h, json={"version": 1, "model": "B"})
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "VERSION_CONFLICT"
    assert err["details"]["current"]["model"] == "A" and err["details"]["current"]["version"] == 2


def test_update_requires_version(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    assert client.patch(f"/api/v1/assets/{a['id']}", headers=h, json={"model": "x"}).status_code == 422


# ---- delete / restore ----------------------------------------------------


def test_soft_delete_requires_reason_and_hides_asset(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    url = f"/api/v1/assets/{a['id']}"
    assert client.request("DELETE", url, headers=h, json={"version": 1}).status_code == 422
    assert client.request("DELETE", url, headers=h, json={"version": 1, "reason": " "}).status_code == 422
    r = client.request("DELETE", url, headers=h, json={"version": 1, "reason": "จำหน่ายแล้ว"})
    assert r.status_code == 204
    assert client.get("/api/v1/assets").json()["total"] == 0
    listed = client.get("/api/v1/assets?include_deleted=true").json()["items"]
    assert listed[0]["deleted_at"] and listed[0]["delete_reason"] == "จำหน่ายแล้ว"
    # still readable directly, but not editable
    assert client.get(url).status_code == 200
    r = client.patch(url, headers=h, json={"version": 2, "model": "x"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "ASSET_DELETED"
    ev = client.get(url + "/events").json()
    assert ev[0]["kind"] == "deleted" and ev[0]["reason"] == "จำหน่ายแล้ว"


def test_restore_is_admin_only(client: TestClient, db: Session) -> None:
    h = signed_in(client, db)
    a = create(client, h)
    url = f"/api/v1/assets/{a['id']}"
    client.request("DELETE", url, headers=h, json={"version": 1, "reason": "ส่งซ่อม"})
    assert client.post(url + "/restore", headers=h).status_code == 403

    admin = TestClient(client.app)
    make_user(db, username="boss", role="admin")
    ha = {"X-CSRF-Token": login(admin, "boss")}
    r = admin.post(url + "/restore", headers=ha)
    assert r.status_code == 200
    assert r.json()["deleted_at"] is None and r.json()["delete_reason"] is None
    assert admin.get(url + "/events").json()[0]["kind"] == "restored"
    assert admin.post(url + "/restore", headers=ha).status_code == 409  # not deleted any more
