import struct
import zlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import AuditLog, Floor
from tests.api.test_floors import signed_in
from tests.seeds.floor1 import seed_floor1


@pytest.fixture
def floor1(db: Session) -> Floor:
    seed_floor1(db)
    return db.scalars(select(Floor).where(Floor.level == 1)).one()


def png(w: int, h: int) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    raw = b"".join(b"\x00" + b"\xff\xff\xff" * w for _ in range(h))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def jpeg(w: int, h: int) -> bytes:
    # SOI, APP0 (JFIF), SOF0 with the size, EOI — enough for the header sniffer
    app0 = b"\xff\xe0" + struct.pack(">H", 16) + b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof0 = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, h, w, 1) + b"\x01\x11\x00"
    return b"\xff\xd8" + app0 + sof0 + b"\xff\xd9"


def upload(
    client: TestClient, floor_id: object, data: bytes, csrf: str, mime: str = "image/png", **params: str
):  # type: ignore[no-untyped-def]
    return client.post(
        f"/api/v1/floors/{floor_id}/plan-image",
        content=data,
        params=params,
        headers={"Content-Type": mime, "X-CSRF-Token": csrf, "X-Filename": "plan%201.png"},
    )


# ---- upload -----------------------------------------------------------------


def test_upload_png_fits_floor_width_and_shows_in_floor_detail(
    client: TestClient, db: Session, floor1: Floor
) -> None:
    h = signed_in(client, db, "it_system")
    r = upload(client, floor1.id, png(200, 100), h["X-CSRF-Token"])
    assert r.status_code == 201, r.text
    img = r.json()
    assert (img["x_m"], img["y_m"], img["width_m"], img["depth_m"]) == (0, 0, 24.3, 12.15)
    assert (img["width_px"], img["height_px"], img["opacity"], img["is_active"]) == (200, 100, 0.5, True)
    assert img["filename"] == "plan 1.png"
    assert img["url"] == f"/api/v1/plan-images/{img['id']}/file"

    d = client.get(f"/api/v1/floors/{floor1.id}").json()
    assert d["plan_image"]["id"] == img["id"]
    assert db.query(AuditLog).filter_by(table_name="floor_plan_images", action="created").count() == 1


def test_upload_with_explicit_calibration(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_system")
    r = upload(
        client, floor1.id, png(2004, 1128), h["X-CSRF-Token"], x_m="-2.25", y_m="-2.325", scale="0.015"
    )
    assert r.status_code == 201, r.text
    img = r.json()
    assert (img["x_m"], img["y_m"], img["width_m"], img["depth_m"]) == (-2.25, -2.325, 30.06, 16.92)


def test_jpeg_accepted(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_system")
    r = upload(client, floor1.id, jpeg(400, 300), h["X-CSRF-Token"], mime="image/jpeg")
    assert r.status_code == 201, r.text
    assert (r.json()["width_px"], r.json()["height_px"]) == (400, 300)


def test_new_upload_replaces_active_image(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_system")
    first = upload(client, floor1.id, png(10, 10), h["X-CSRF-Token"]).json()
    second = upload(client, floor1.id, png(20, 10), h["X-CSRF-Token"]).json()
    d = client.get(f"/api/v1/floors/{floor1.id}").json()
    assert d["plan_image"]["id"] == second["id"] != first["id"]


@pytest.mark.parametrize(
    ("data", "mime", "code"),
    [
        (
            b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
            "image/png",
            "UNSUPPORTED_IMAGE",
        ),
        (b"GIF89a\x01\x00\x01\x00", "image/gif", "UNSUPPORTED_IMAGE"),
        (b"\x89PNG\r\n\x1a\n" + b"\x00" * 4, "image/png", "UNSUPPORTED_IMAGE"),  # truncated
        (b"", "image/png", "UNSUPPORTED_IMAGE"),
    ],
)
def test_rejects_non_images(
    client: TestClient, db: Session, floor1: Floor, data: bytes, mime: str, code: str
) -> None:
    h = signed_in(client, db, "it_system")
    r = upload(client, floor1.id, data, h["X-CSRF-Token"], mime=mime)
    assert r.status_code == 415 and r.json()["error"]["code"] == code


def test_content_type_must_match_bytes(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_system")
    r = upload(client, floor1.id, png(5, 5), h["X-CSRF-Token"], mime="image/jpeg")
    assert r.status_code == 415


def test_rejects_too_large(
    client: TestClient, db: Session, floor1: Floor, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("app.services.plan_images.MAX_BYTES", 1000)
    h = signed_in(client, db, "it_system")
    r = upload(client, floor1.id, png(200, 200) + b"\x00" * 2000, h["X-CSRF-Token"])
    assert r.status_code == 413 and r.json()["error"]["code"] == "FILE_TOO_LARGE"


def test_viewer_cannot_upload_and_csrf_required(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_operator")
    assert upload(client, floor1.id, png(5, 5), h["X-CSRF-Token"]).status_code == 403
    r = client.post(
        f"/api/v1/floors/{floor1.id}/plan-image", content=png(5, 5), headers={"Content-Type": "image/png"}
    )
    assert r.status_code == 403


def test_unknown_floor(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_system")
    r = upload(client, "00000000-0000-0000-0000-000000000000", png(5, 5), h["X-CSRF-Token"])
    assert r.status_code == 404


# ---- serve ------------------------------------------------------------------


def test_file_served_with_safe_headers(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_system")
    data = png(30, 20)
    img = upload(client, floor1.id, data, h["X-CSRF-Token"]).json()
    r = client.get(img["url"])
    assert r.status_code == 200 and r.content == data
    assert r.headers["content-type"] == "image/png"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert "private" in r.headers["cache-control"]

    stored = list(Path(get_settings().upload_dir).glob("*"))
    assert any(p.read_bytes() == data for p in stored)
    assert all("plan" not in p.name for p in stored)  # never named after the user's filename


def test_file_requires_login(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_system")
    img = upload(client, floor1.id, png(5, 5), h["X-CSRF-Token"]).json()
    client.post("/api/v1/auth/logout", headers=h)
    assert client.get(img["url"]).status_code == 401


# ---- adjust -----------------------------------------------------------------


def test_patch_position_opacity_and_hide(client: TestClient, db: Session, floor1: Floor) -> None:
    h = signed_in(client, db, "it_system")
    img = upload(client, floor1.id, png(10, 5), h["X-CSRF-Token"]).json()
    r = client.patch(
        f"/api/v1/plan-images/{img['id']}",
        json={
            "version": img["version"],
            "x_m": -1,
            "y_m": -0.5,
            "width_m": 26,
            "depth_m": 13,
            "opacity": 0.3,
        },
        headers=h,
    )
    assert r.status_code == 200, r.text
    out = r.json()
    assert (out["x_m"], out["width_m"], out["opacity"], out["version"]) == (-1, 26, 0.3, img["version"] + 1)

    stale = client.patch(
        f"/api/v1/plan-images/{img['id']}", json={"version": img["version"], "opacity": 1}, headers=h
    )
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "VERSION_CONFLICT"

    hide = client.patch(
        f"/api/v1/plan-images/{img['id']}", json={"version": out["version"], "is_active": False}, headers=h
    )
    assert hide.status_code == 200
    assert client.get(f"/api/v1/floors/{floor1.id}").json()["plan_image"] is None


@pytest.mark.parametrize("body", [{"opacity": 1.5}, {"width_m": 0}, {"x_m": 10_000}])
def test_patch_validation(client: TestClient, db: Session, floor1: Floor, body: dict[str, float]) -> None:
    h = signed_in(client, db, "it_system")
    img = upload(client, floor1.id, png(10, 5), h["X-CSRF-Token"]).json()
    r = client.patch(f"/api/v1/plan-images/{img['id']}", json={"version": img["version"], **body}, headers=h)
    assert r.status_code == 422


# ---- seed -------------------------------------------------------------------


def test_with_a_key_file_the_plan_image_is_encrypted_on_disk(
    client: TestClient, db: Session, floor1: Floor, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """SPEC §31.2 (AR.2)."""
    from app.dbops import keys

    monkeypatch.setattr(get_settings(), "keys_file", tmp_path / "keys.json")
    keys.init()
    h = signed_in(client, db, "it_system")
    data = png(30, 20)
    img = upload(client, floor1.id, data, h["X-CSRF-Token"]).json()
    newest = max(Path(get_settings().upload_dir).glob("*"), key=lambda p: p.stat().st_mtime_ns)
    assert newest.read_bytes()[:4] == b"VKF1"
    assert client.get(img["url"]).content == data
