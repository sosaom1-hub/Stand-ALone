"""BG.1: housekeeping runs in the background, one at a time; old finished mail rows are pruned."""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import NotifyOutbox
from app.monitor import scheduler as sched_mod
from app.monitor.scheduler import Scheduler

NOW = datetime(2026, 12, 15, 3, 0, tzinfo=UTC)


def _quiet(sch: Scheduler, monkeypatch: pytest.MonkeyPatch) -> dict[str, int]:
    calls = {"beat": 0, "house": 0}

    async def noop() -> None: ...

    async def noop_n() -> int:
        return 0

    async def beat() -> None:
        calls["beat"] += 1

    monkeypatch.setattr(sched_mod, "TICK_S", 0.02)
    monkeypatch.setattr(sch, "run_once", noop_n)
    monkeypatch.setattr(sch, "send_mail", noop)
    monkeypatch.setattr(sch, "heartbeat", beat)
    monkeypatch.setattr(sch, "start_nightly", lambda: None)
    monkeypatch.setattr(sch, "start_weekly_verify", lambda: None)
    monkeypatch.setattr(sched_mod, "HEARTBEAT_EVERY_S", 0)
    monkeypatch.setattr(sched_mod, "HOUSEKEEP_EVERY", timedelta(0))
    return calls


def test_heartbeat_keeps_ticking_while_housekeep_is_slow_and_runs_once(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    sch = Scheduler(lambda: Session(engine))
    calls = _quiet(sch, monkeypatch)
    release = asyncio.Event()

    async def slow() -> dict[str, int]:
        calls["house"] += 1
        await release.wait()
        return {"rolled_hours": 0, "purged": 0}

    monkeypatch.setattr(sch, "housekeep", slow)

    async def go() -> tuple[int, int]:
        stop = asyncio.Event()
        runner = asyncio.create_task(sch.run_forever(stop))
        await asyncio.sleep(0.3)  # many ticks while the housekeep is stuck
        seen = (calls["beat"], calls["house"])
        release.set()
        stop.set()
        await asyncio.wait_for(runner, 2)
        return seen

    beats, houses = asyncio.run(go())
    assert beats >= 3  # the heartbeat did not wait for housekeep
    assert houses == 1  # later starts were skipped while it ran


def test_a_second_start_is_skipped_while_one_runs(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    sch = Scheduler(lambda: Session(engine))
    n = 0

    async def slow() -> dict[str, int]:
        nonlocal n
        n += 1
        await asyncio.sleep(0.1)
        return {"rolled_hours": 0, "purged": 0}

    monkeypatch.setattr(sch, "housekeep", slow)

    async def go() -> None:
        sch._start_housekeep()
        sch._start_housekeep()
        await sch._housekeeping  # type: ignore[misc]
        sch._start_housekeep()  # free again
        await sch._housekeeping  # type: ignore[misc]

    asyncio.run(go())
    assert n == 2


def test_a_failing_housekeep_is_logged_not_raised(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    sch = Scheduler(lambda: Session(engine))

    async def boom() -> dict[str, int]:
        raise RuntimeError("x")

    monkeypatch.setattr(sch, "housekeep", boom)

    async def go() -> None:
        sch._start_housekeep()
        await sch._housekeeping  # type: ignore[misc]

    asyncio.run(go())  # no exception


def test_housekeep_prunes_old_final_outbox_rows_only(db: Session, engine: Engine) -> None:
    def mail(status: str, age_days: int) -> NotifyOutbox:
        return NotifyOutbox(
            event="test", sender="a@x.th", recipients=["b@x.th"], subject=f"{status}{age_days}", body="",
            status=status, created_at=NOW - timedelta(days=age_days),
        )  # fmt: skip

    old_final = [mail(s, 100) for s in ("sent", "failed", "expired")]
    keep = [mail("pending", 100), mail("sent", 10), mail("failed", 89)]
    db.add_all(old_final + keep)
    db.commit()
    kept_ids = {m.id for m in keep}
    sch = Scheduler(lambda: Session(engine), clock=lambda: NOW)
    assert asyncio.run(sch.housekeep())["outbox_pruned"] == 3
    db.expire_all()
    assert set(db.scalars(select(NotifyOutbox.id))) == kept_ids
