"""Task 20 / SPEC §12: security headers on every response, and the built app served with a strict CSP.

The API never returns pages, so its CSP allows nothing. The app's CSP allows only this origin (no inline
script or style, no eval): styles go through the CSSOM (CR.6) and the theme bootstrap is a file.
"""

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from app.security import API_CSP, APP_CSP

ROOT = Path(__file__).resolve().parents[3]


def test_every_api_answer_carries_the_headers(client: TestClient) -> None:
    r = client.get("/api/v1/health")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["referrer-policy"] == "same-origin"
    assert r.headers["x-frame-options"] == "DENY"
    assert r.headers["content-security-policy"] == API_CSP
    assert "default-src 'none'" in API_CSP and "frame-ancestors 'none'" in API_CSP
    denied = client.get("/api/v1/assets")  # errors too
    assert denied.status_code == 401 and denied.headers["x-content-type-options"] == "nosniff"


def test_the_api_docs_page_still_loads_its_own_scripts(client: TestClient) -> None:
    r = client.get("/api/docs")
    assert r.status_code == 200
    assert "content-security-policy" not in r.headers  # Swagger UI needs its CDN; it is a dev aid only
    assert r.headers["x-content-type-options"] == "nosniff"


def test_the_app_policy_allows_only_this_origin() -> None:
    d = dict(x.strip().split(" ", 1) for x in APP_CSP.split(";") if x.strip())
    assert d["default-src"] == "'self'" and d["script-src"] == "'self'" and d["style-src"] == "'self'"
    assert d["object-src"] == "'none'" and d["base-uri"] == "'none'" and d["frame-ancestors"] == "'none'"
    assert "unsafe" not in APP_CSP


def test_the_built_app_is_served_with_the_app_policy(tmp_path: Path) -> None:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html><title>App</title>", encoding="utf-8")
    (tmp_path / "assets" / "index-abc.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "theme.js").write_text("void 0", encoding="utf-8")
    c = TestClient(create_app(static_dir=tmp_path))
    home = c.get("/")
    assert home.status_code == 200 and "<title>App</title>" in home.text
    assert home.headers["content-security-policy"] == APP_CSP
    assert home.headers["cache-control"] == "no-cache"  # a new build is picked up at once
    deep = c.get("/floors/1?asset=x")  # the app's own addresses all get the page
    assert deep.status_code == 200 and "<title>App</title>" in deep.text
    assert c.get("/assets").text == home.text  # the table's old address, not the build folder
    js = c.get("/assets/index-abc.js")
    assert js.status_code == 200 and js.text == "console.log(1)"
    assert "immutable" in js.headers["cache-control"]
    assert c.get("/theme.js").text == "void 0"
    assert c.get("/api/v1/nope").status_code == 404  # never the page for an unknown API path
    assert c.post("/api/v1/nope", json={}).status_code == 404  # nor a 405 from a catch-all route
    assert c.get("/api/v1/health").json()["status"] in ("ok", "error")  # routes win
    assert c.get("/../backend/.env").status_code in (200, 404)  # normalised: never a file outside the folder
    assert "DATABASE_URL" not in c.get("/..%2F..%2Fbackend%2F.env").text


def test_no_built_app_means_no_page_routes(tmp_path: Path) -> None:
    c = TestClient(create_app(static_dir=tmp_path / "missing"))
    assert c.get("/floors/1").status_code == 404


def test_the_e2e_dev_server_uses_the_same_policy() -> None:
    """Playwright runs the app under this CSP (plus Vite's nonce), so a violation fails e2e (csp.spec.ts).
    The build must not inline assets as data: URIs (it did with fonts: `font-src 'self'` blocks them); dev
    never does, so this setting keeps the built app and e2e alike."""
    vite = (ROOT / "frontend" / "vite.config.ts").read_text(encoding="utf-8")
    assert APP_CSP in vite
    assert "assetsInlineLimit: 0" in vite


def test_the_hardening_headers_of_33_h8(client: TestClient) -> None:
    r = client.get("/api/v1/health")
    assert r.headers["cross-origin-opener-policy"] == "same-origin"
    assert r.headers["cross-origin-resource-policy"] == "same-origin"
    pp = r.headers["permissions-policy"]
    # no page uses the device camera: stocktake scans with the phone's own camera app opening the label's URL
    assert "camera=()" in pp and "microphone=()" in pp and "geolocation=()" in pp


def test_an_unexpected_error_shows_no_stack_trace() -> None:
    app = create_app()

    @app.get("/api/v1/__boom")
    def boom() -> None:
        raise RuntimeError("secret detail in a traceback")

    r = TestClient(app, raise_server_exceptions=False).get("/api/v1/__boom")
    assert r.status_code == 500
    assert r.json()["error"]["code"] == "INTERNAL_ERROR"
    assert "secret detail" not in r.text and "Traceback" not in r.text
    assert r.headers["x-content-type-options"] == "nosniff"


def test_serve_frontend_false_answers_the_api_only(tmp_path: Path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """SPEC §53.2: when a proxy serves the build; a copy left in app/static must not be served."""
    from app.config import get_settings

    (tmp_path / "index.html").write_text("<!doctype html><title>App</title>", encoding="utf-8")
    monkeypatch.setattr(get_settings(), "serve_frontend", False)
    c = TestClient(create_app(static_dir=tmp_path))
    assert c.get("/").status_code == 404
    assert c.get("/floors/1").status_code == 404
    assert c.get("/api/v1/health").json()["status"] in ("ok", "degraded")
