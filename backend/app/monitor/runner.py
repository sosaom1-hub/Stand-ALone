"""Run one check's probe. Shared by the 'run now' API and the scheduler."""

from dataclasses import dataclass

from app.monitor.probes import ProbeResult, probe_http, probe_icmp, probe_tcp


@dataclass(frozen=True)
class CheckSpec:
    kind: str
    target: str
    port: int | None
    path: str | None
    timeout_ms: int


async def run_probe(c: CheckSpec) -> ProbeResult:
    if c.kind == "icmp":
        return await probe_icmp(c.target, c.timeout_ms)
    if c.kind == "tcp" and c.port:
        return await probe_tcp(c.target, c.port, c.timeout_ms)
    if c.kind == "http":
        return await probe_http(c.target, c.port or 80, c.path or "/", c.timeout_ms)
    return ProbeResult(False, None, f"ตั้งค่าการตรวจไม่ครบ ({c.kind})")
