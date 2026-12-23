"""Status rules. Pure functions: results in, status out — no database, no clock of their own.

- `fail_threshold` failures in a row → down (one blip is not an outage)
- answering but slower than `warn_latency_ms` WARN_RUN times in a row → warn
- no results yet, or none newer than STALE_FACTOR × interval → nodata (the checker may have stopped)
- an asset with several checks takes the worst one; maintenance comes with Task 13
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

WARN_RUN = 3
STALE_FACTOR = 3
SEVERITY = {"nodata": 0, "ok": 1, "warn": 2, "down": 3}


@dataclass(frozen=True)
class Sample:
    ok: bool
    latency_ms: float | None
    at: datetime
    detail: str = ""


@dataclass(frozen=True)
class CheckState:
    status: str
    reason: str
    last_at: datetime | None


def _ms(v: float | None) -> str:
    return f"{v:g} ms" if v is not None else "-"


def check_status(
    samples: Sequence[Sample],
    *,
    fail_threshold: int,
    warn_latency_ms: int,
    interval_s: int,
    now: datetime,
    label: str,
) -> CheckState:
    """Status of one check from its latest results, newest first."""
    if not samples:
        return CheckState("nodata", f"{label}: ยังไม่มีผลตรวจ", None)
    latest = samples[0]
    if now - latest.at > timedelta(seconds=STALE_FACTOR * interval_s):
        minutes = max(1, round((now - latest.at).total_seconds() / 60))
        return CheckState("nodata", f"{label}: ไม่มีผลตรวจใหม่ {minutes} นาที (ตัวตรวจอาจหยุดทำงาน)", latest.at)

    fails = 0
    for x in samples:
        if x.ok:
            break
        fails += 1
    if fails >= fail_threshold:
        return CheckState("down", f"{label}: ไม่ตอบ {fails} ครั้งติดกัน — {latest.detail}".rstrip(" —"), latest.at)
    if fails:
        seen_up = any(x.ok for x in samples[fails:])
        status = "ok" if seen_up else "nodata"
        return CheckState(
            status, f"{label}: ล้มเหลว {fails}/{fail_threshold} ครั้งล่าสุด — {latest.detail}", latest.at
        )

    run = samples[:WARN_RUN]
    if len(run) == WARN_RUN and all(x.ok and (x.latency_ms or 0) > warn_latency_ms for x in run):
        avg = sum(x.latency_ms or 0 for x in run) / WARN_RUN
        return CheckState(
            "warn",
            f"{label}: ตอบช้า เฉลี่ย {avg:.0f} ms ({WARN_RUN} ครั้งติดกัน เกิน {warn_latency_ms} ms)",
            latest.at,
        )
    return CheckState("ok", f"{label}: ตอบปกติ {_ms(latest.latency_ms)}", latest.at)


def asset_status(states: Sequence[CheckState]) -> CheckState:
    """The worst of an asset's checks; the newest result time across them."""
    if not states:
        return CheckState("nodata", "ยังไม่ได้ตั้งค่าการตรวจ", None)
    worst = max(states, key=lambda st: SEVERITY[st.status])
    times = [st.last_at for st in states if st.last_at is not None]
    return CheckState(worst.status, worst.reason, max(times) if times else None)
