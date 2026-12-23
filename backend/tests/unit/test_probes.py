import asyncio
import socket
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from app.monitor.probes import ProbeResult, probe_http, probe_icmp, probe_tcp, valid_target


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        code = {"/ok": 200, "/login": 401, "/boom": 503, "/moved": 302}.get(self.path, 404)
        self.send_response(code)
        if code == 302:
            self.send_header("Location", "http://192.0.2.1/elsewhere")  # must not be followed
        self.end_headers()

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture(scope="module")
def http_port() -> Iterator[int]:
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv.server_address[1]
    srv.shutdown()


@pytest.fixture
def closed_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()  # nothing listens here now
    return int(port)


def run(coro: object) -> ProbeResult:
    return asyncio.run(coro)  # type: ignore[arg-type]


# ---- TCP ----


def test_tcp_open_port(http_port: int) -> None:
    r = run(probe_tcp("127.0.0.1", http_port, 1000))
    assert r.ok and r.latency_ms is not None and r.latency_ms >= 0


def test_tcp_closed_port(closed_port: int) -> None:
    r = run(probe_tcp("127.0.0.1", closed_port, 1000))
    assert not r.ok and r.latency_ms is None and "ปฏิเสธ" in r.detail


def test_tcp_timeout() -> None:
    r = run(probe_tcp("192.0.2.1", 443, 200))  # TEST-NET-1: never answers
    assert not r.ok and "หมดเวลา" in r.detail


# ---- HTTP ----


@pytest.mark.parametrize(
    ("path", "ok", "code"), [("/ok", True, "200"), ("/login", True, "401"), ("/boom", False, "503")]
)
def test_http_status(http_port: int, path: str, ok: bool, code: str) -> None:
    r = run(probe_http("127.0.0.1", http_port, path, 1000))
    assert r.ok is ok and code in r.detail


def test_http_does_not_follow_redirects(http_port: int) -> None:
    r = run(probe_http("127.0.0.1", http_port, "/moved", 1000))
    assert r.ok and "302" in r.detail


def test_http_refused(closed_port: int) -> None:
    r = run(probe_http("127.0.0.1", closed_port, "/", 1000))
    assert not r.ok


# ---- ICMP ----


def test_icmp_localhost() -> None:
    r = run(probe_icmp("127.0.0.1", 1000))
    assert r.ok and r.latency_ms is not None


def test_icmp_no_reply() -> None:
    r = run(probe_icmp("192.0.2.1", 300))
    assert not r.ok and r.latency_ms is None


# ---- targets ----


@pytest.mark.parametrize("t", ["192.0.2.21", "fe80::1", "nas01", "printer-2f.example.local", "localhost"])
def test_valid_targets(t: str) -> None:
    assert valid_target(t)


@pytest.mark.parametrize(
    "t",
    [
        "",
        "http://10.0.0.1",
        "10.0.0.1/24",
        "a b",
        "-bad.host",
        "x" * 254,
        "host:80",
        "10.0.0.1;rm -rf /",
        "..",
        "a..b",
    ],
)
def test_invalid_targets(t: str) -> None:
    assert not valid_target(t)


# ---- runner dispatch ----


def test_runner_dispatches_by_kind(http_port: int) -> None:
    from app.monitor.runner import CheckSpec, run_probe

    assert run(run_probe(CheckSpec("icmp", "127.0.0.1", None, None, 1000))).ok
    assert run(run_probe(CheckSpec("tcp", "127.0.0.1", http_port, None, 1000))).ok
    assert run(run_probe(CheckSpec("http", "127.0.0.1", http_port, "/ok", 1000))).detail == "HTTP 200"
    bad = run(run_probe(CheckSpec("tcp", "127.0.0.1", None, None, 1000)))
    assert not bad.ok and "ไม่ครบ" in bad.detail


def test_icmp_unknown_host_is_a_result_not_an_exception() -> None:
    r = run(probe_icmp("no-such-host.invalid", 500))
    assert not r.ok and "ping ไม่ได้" in r.detail


def test_https_scheme_for_443() -> None:
    r = run(probe_http("127.0.0.1", 443, "/", 300))  # nothing listens on 443 locally
    assert not r.ok and r.detail.startswith("HTTP:")
