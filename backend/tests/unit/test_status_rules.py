"""Status rules (SPEC §4.4): threshold → down, slow 3 in a row → warn, nothing → nodata, stale → nodata."""

from datetime import UTC, datetime, timedelta

from app.monitor.status import CheckState, Sample, asset_status, check_status

NOW = datetime(2026, 11, 11, 9, 0, tzinfo=UTC)


def s(ok: bool, latency: float | None = 5.0, ago_s: int = 0, detail: str = "") -> Sample:
    return Sample(ok=ok, latency_ms=latency if ok else None, at=NOW - timedelta(seconds=ago_s), detail=detail)


def run(samples: list[Sample], threshold: int = 3, warn: int = 200, interval: int = 60) -> CheckState:
    return check_status(
        samples, fail_threshold=threshold, warn_latency_ms=warn, interval_s=interval, now=NOW, label="ping"
    )


def test_no_results_is_nodata() -> None:
    st = run([])
    assert st.status == "nodata"
    assert "ยังไม่มีผลตรวจ" in st.reason


def test_answering_is_ok_with_latency() -> None:
    st = run([s(True, 4.2), s(True, 3.9, 60)])
    assert st.status == "ok"
    assert "4.2 ms" in st.reason
    assert st.last_at == NOW


def test_down_only_after_threshold_consecutive_failures() -> None:
    history = [s(True, ago_s=180)]
    fails = [
        s(False, ago_s=120, detail="x"),
        s(False, ago_s=60, detail="y"),
        s(False, detail="ไม่ตอบ ping ภายใน 2000 ms"),
    ]
    # newest first
    assert run([fails[2], *history]).status == "ok"  # 1/3: not down yet
    assert "1/3" in run([fails[2], *history]).reason
    assert run([fails[2], fails[1], *history]).status == "ok"  # 2/3
    st = run([fails[2], fails[1], fails[0], *history])
    assert st.status == "down"
    assert "3 ครั้งติดกัน" in st.reason
    assert "ไม่ตอบ ping" in st.reason  # the probe's own words
    assert run([fails[2], fails[1]], threshold=2).status == "down"


def test_failures_with_nothing_good_before_are_not_yet_known() -> None:
    st = run([s(False, detail="x")])
    assert st.status == "nodata"
    assert "1/3" in st.reason


def test_recovers_as_soon_as_it_answers_again() -> None:
    assert run([s(True), s(False, ago_s=60), s(False, ago_s=120), s(False, ago_s=180)]).status == "ok"


def test_warn_when_slow_three_times_in_a_row() -> None:
    slow = [s(True, 350, 0), s(True, 410, 60), s(True, 300, 120)]
    st = run(slow, warn=200)
    assert st.status == "warn"
    assert "ช้า" in st.reason and "200 ms" in st.reason
    assert run(slow[:2] + [s(True, 20, 120)], warn=200).status == "ok"  # only two slow
    assert run(slow[:2], warn=200).status == "ok"  # not three samples yet


def test_stale_results_mean_nodata() -> None:
    st = run([s(True, ago_s=3 * 60 + 1)], interval=60)
    assert st.status == "nodata"
    assert "ไม่มีผลตรวจใหม่" in st.reason
    assert run([s(True, ago_s=3 * 60 - 1)], interval=60).status == "ok"


def test_asset_takes_the_worst_check() -> None:
    ok = CheckState("ok", "ping: ตอบ", NOW)
    warn = CheckState("warn", "http: ช้า", NOW)
    down = CheckState("down", "tcp: ไม่ตอบ", NOW - timedelta(seconds=5))
    nodata = CheckState("nodata", "ยังไม่มีผลตรวจ", None)
    assert asset_status([ok, warn, down]).status == "down"
    assert asset_status([ok, warn, down]).reason == "tcp: ไม่ตอบ"
    assert asset_status([ok, warn]).status == "warn"
    assert asset_status([nodata, ok]).status == "ok"  # one check still warming up doesn't hide the other
    assert asset_status([nodata]).status == "nodata"
    empty = asset_status([])
    assert empty.status == "nodata"
    assert "ยังไม่ได้ตั้งค่าการตรวจ" in empty.reason
    assert asset_status([ok, warn]).last_at == NOW
