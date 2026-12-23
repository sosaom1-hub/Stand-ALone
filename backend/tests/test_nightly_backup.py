"""q-nightly-backup: the monitor makes the nightly backup at 01:00 Bangkok time, once a day, and catches up
after the Mac slept through it (launchd cannot reach ~/Desktop under macOS privacy rules)."""

import asyncio
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.dbops import backups
from app.monitor import scheduler as sched

TZ = ZoneInfo("Asia/Bangkok")


def at(day: int, hh: int, mm: int = 0) -> datetime:
    return datetime(2026, 12, day, hh, mm, tzinfo=TZ).astimezone(UTC)


def fake(kind: str, when: datetime) -> backups.Backup:
    return backups.Backup(
        id=f"{kind}-x",
        file="x.dump",
        kind=kind,
        created_at=when.isoformat(),
        size=1,
        sha256="0",
        alembic_revision=None,
    )


class Clock:
    def __init__(self) -> None:
        self.now = at(1, 0)

    def __call__(self) -> datetime:
        return self.now


def make(engine: Engine, clock: Clock, made: list[datetime], fail: bool = False) -> sched.Scheduler:
    def backup() -> backups.Backup:
        made.append(clock.now)
        if fail:
            raise backups.BackupFailed("pg_dump: connection refused")
        return fake("nightly", clock.now)

    return sched.Scheduler(lambda: Session(engine), clock=clock, backup=backup)


def walk(s: sched.Scheduler, clock: Clock, times: list[datetime]) -> None:
    async def go() -> None:
        for t in times:
            clock.now = t
            s.start_nightly()
            if s.nightly_task is not None:
                await s.nightly_task

    asyncio.run(go())


@pytest.fixture(autouse=True)
def no_backups_on_disk(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(backups, "listing", lambda: [])


def test_once_a_day_at_one_in_the_morning(engine: Engine) -> None:
    clock, made = Clock(), []
    s = make(engine, clock, made)
    walk(
        s,
        clock,
        [
            at(1, 0, 30),
            at(1, 0, 59),
            at(1, 1, 0),
            at(1, 1, 1),
            at(1, 13),
            at(1, 23, 59),
            at(2, 0, 30),
            at(2, 1, 0),
            at(2, 2),
        ],
    )
    assert made == [at(1, 1, 0), at(2, 1, 0)]


def test_catches_up_after_the_mac_slept_through_one_oclock(engine: Engine) -> None:
    clock, made = Clock(), []
    s = make(engine, clock, made)
    walk(s, clock, [at(1, 0, 50), at(1, 8, 15), at(1, 8, 16)])
    assert made == [at(1, 8, 15)]


def test_never_twice_when_that_day_already_has_one(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    """A restarted monitor finds this morning's nightly backup on disk and leaves it at that."""
    monkeypatch.setattr(
        backups, "listing", lambda: [fake("manual", at(1, 0, 40)), fake("nightly", at(1, 1, 0))]
    )
    clock, made = Clock(), []
    s = make(engine, clock, made)
    walk(s, clock, [at(1, 9), at(1, 10)])
    assert made == []
    # a manual one is not the nightly
    monkeypatch.setattr(backups, "listing", lambda: [fake("manual", at(1, 9))])
    walk(s, clock, [at(2, 1, 5)])
    assert made == [at(2, 1, 5)]


def test_a_failure_is_logged_and_alerted_and_not_retried_that_day(
    engine: Engine, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    sent: list[tuple[str, str, list[tuple[str, str]]]] = []
    monkeypatch.setattr(
        sched.notify,
        "queue_message",
        lambda db, event, subject, facts, link, now: sent.append((event, subject, facts)) or [],
    )
    clock, made = Clock(), []
    s = make(engine, clock, made, fail=True)
    walk(s, clock, [at(1, 1), at(1, 1, 1), at(1, 12)])
    assert made == [at(1, 1)]
    assert len(sent) == 1 and sent[0][0] == "reminder"
    assert "connection refused" in str(sent[0][2])
    assert "nightly backup failed" in caplog.text


def test_success_is_logged(engine: Engine, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level("INFO", logger="app.monitor")
    clock, made = Clock(), []
    s = make(engine, clock, made)
    walk(s, clock, [at(1, 1)])
    assert "nightly backup nightly-x" in caplog.text
