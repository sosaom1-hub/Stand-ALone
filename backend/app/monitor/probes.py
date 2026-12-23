"""Reachability probes. Each returns a ProbeResult and never raises for network problems.

They only ever contact the one host they are given (no scanning) and send no credentials.
"""

import asyncio
import contextlib
import ipaddress
import re
import time
from dataclasses import dataclass

import httpx
from icmplib import async_ping
from icmplib.exceptions import ICMPLibError

_LABEL = re.compile(r"^(?!-)[A-Za-z0-9-]{1,63}(?<!-)$")


@dataclass(frozen=True)
class ProbeResult:
    ok: bool
    latency_ms: float | None
    detail: str


def valid_target(t: str) -> bool:
    """An IP address or a DNS host name — nothing else (no URLs, ports, ranges or shell text)."""
    if not t or len(t) > 253:
        return False
    try:
        ipaddress.ip_address(t)
        return True
    except ValueError:
        pass
    return all(_LABEL.match(part) for part in t.rstrip(".").split("."))


def _ms(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 2)


async def probe_icmp(target: str, timeout_ms: int) -> ProbeResult:
    try:
        host = await async_ping(target, count=1, timeout=timeout_ms / 1000, privileged=False)
    except ICMPLibError as e:
        return ProbeResult(False, None, f"ping ไม่ได้: {type(e).__name__}")
    except OSError as e:
        return ProbeResult(False, None, f"ping ไม่ได้: {e.strerror or type(e).__name__}")
    if host.is_alive:
        return ProbeResult(True, round(host.avg_rtt, 2), "ตอบกลับ ping")
    return ProbeResult(False, None, f"ไม่ตอบ ping ภายใน {timeout_ms} ms")


async def probe_tcp(target: str, port: int, timeout_ms: int) -> ProbeResult:
    start = time.perf_counter()
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(target, port), timeout_ms / 1000)
    except TimeoutError:
        return ProbeResult(False, None, f"พอร์ต {port}: หมดเวลา ({timeout_ms} ms)")
    except ConnectionRefusedError:
        return ProbeResult(False, None, f"พอร์ต {port}: ถูกปฏิเสธการเชื่อมต่อ")
    except OSError as e:
        return ProbeResult(False, None, f"พอร์ต {port}: เชื่อมต่อไม่ได้ ({e.strerror or type(e).__name__})")
    latency = _ms(start)
    writer.close()
    with contextlib.suppress(OSError):
        await writer.wait_closed()
    return ProbeResult(True, latency, f"พอร์ต {port} เปิดอยู่")


async def probe_http(
    target: str, port: int, path: str, timeout_ms: int, https: bool | None = None
) -> ProbeResult:
    """GET the page. Up = any answer below 500 (a login page's 401 still means the device is alive).
    Redirects are not followed and certificates are not verified: this checks reachability only
    and sends nothing secret (internal devices commonly use self-signed certificates)."""
    scheme = "https" if (https if https is not None else port == 443) else "http"
    host = f"[{target}]" if ":" in target else target
    url = f"{scheme}://{host}:{port}{path}"
    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(verify=False, follow_redirects=False, timeout=timeout_ms / 1000) as c:  # noqa: S501
            r = await c.get(url, headers={"User-Agent": "ITOps-Monitor/1"})
    except httpx.TimeoutException:
        return ProbeResult(False, None, f"HTTP: หมดเวลา ({timeout_ms} ms)")
    except httpx.HTTPError as e:
        return ProbeResult(False, None, f"HTTP: เชื่อมต่อไม่ได้ ({type(e).__name__})")
    latency = _ms(start)
    return ProbeResult(r.status_code < 500, latency, f"HTTP {r.status_code}")
