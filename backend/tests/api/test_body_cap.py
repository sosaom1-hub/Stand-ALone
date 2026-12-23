"""q-body-cap: every API request body is capped (settings.body_max_bytes, 1 MB) whether it declares its size
or streams it; the raw uploads that keep their own larger cap are listed by path, and no raw upload is
missed."""

import ast
import re
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import body_cap
from app.config import get_settings
from tests.api.test_checks import signed_in

API = "/api/v1"
BIG = b"{" + b" " * get_settings().body_max_bytes + b"}"
UPLOADS = [  # each with an id that does not exist: past the body cap, the route itself answers
    "/bulk/assets",
    "/form-docs/00000000-0000-0000-0000-000000000000/files",
    "/import/assets",
    "/ma/rounds/00000000-0000-0000-0000-000000000000/scans",
    "/org/import/preview",
    "/floors/00000000-0000-0000-0000-000000000000/plan-image",
    "/repairs/import",
    "/repairs/00000000-0000-0000-0000-000000000000/files",
    "/software/00000000-0000-0000-0000-000000000000/files",
    "/server-room-checks/rounds/00000000-0000-0000-0000-000000000000/files",
    "/admin/bcp/drills/00000000-0000-0000-0000-000000000000/files",
    "/tracks/00000000-0000-0000-0000-000000000000/files",
]


def _too_big(r: object) -> bool:
    return r.status_code == 413 and r.json()["error"]["code"] == "BODY_TOO_LARGE"  # type: ignore[attr-defined]


def test_a_json_body_over_the_cap_is_refused(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    r = client.post(f"{API}/assets", headers={**h, "Content-Type": "application/json"}, content=BIG)
    assert _too_big(r)
    r = client.patch(f"{API}/assets/00000000-0000-0000-0000-000000000000", headers=h, content=BIG)
    assert _too_big(r)


def test_a_streamed_body_without_a_length_is_counted(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")

    def chunks() -> Iterator[bytes]:
        for _ in range(20):
            yield b" " * (get_settings().body_max_bytes // 10)

    r = client.post(f"{API}/assets", headers={**h, "Content-Type": "application/json"}, content=chunks())
    assert _too_big(r)


def test_a_normal_request_passes(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_support")
    r = client.post(f"{API}/assets", headers=h, json={"name": "PC 1", "type_code": "pc"})
    assert r.status_code == 201, r.text


@pytest.mark.parametrize("path", UPLOADS)
def test_each_upload_keeps_its_own_larger_cap(client: TestClient, db: Session, path: str) -> None:
    h = signed_in(client, db, "it_system")
    r = client.post(f"{API}{path}", headers={**h, "Content-Type": "image/png"}, content=b"\x89PNG" + BIG)
    assert not _too_big(r), r.text


def test_every_route_that_reads_its_own_body_is_exempt_or_smaller() -> None:
    """A new raw upload has to be listed in body_cap.EXEMPT, or it would stop at 1 MB."""
    found = []
    for f in sorted(Path(__file__).resolve().parents[2].glob("app/api/*.py")):
        src = f.read_text(encoding="utf-8")
        m = re.search(r'APIRouter\([^)]*prefix="([^"]*)"', src)
        prefix = m.group(1) if m else ""
        for node in ast.walk(ast.parse(src)):
            if not isinstance(node, ast.AsyncFunctionDef | ast.FunctionDef):
                continue
            body = ast.get_source_segment(src, node) or ""
            if not any(k in body for k in ("request.stream()", "_read_limited(", "await _body(")):
                continue
            for d in node.decorator_list:
                if (
                    isinstance(d, ast.Call)
                    and isinstance(d.func, ast.Attribute)
                    and d.func.attr in ("post", "put")
                ):
                    found.append(prefix + d.args[0].value)  # type: ignore[attr-defined]
    assert len(found) >= 3
    # agent _body() cap (256 KB) and the RO.1 install log (64 KB) are under the body cap
    smaller = {"/agent/report", "/agent/install-results", "/agent/install-log"}
    for path in found:
        sample = "/api/v1" + re.sub(r"\{[^}]+\}", "x", path)
        assert path in smaller or body_cap.EXEMPT.match(sample), path
