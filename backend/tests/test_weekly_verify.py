"""q-bcp-weekly-verify (SPEC §53.4): the monitor verifies the newest backup once a week from Sunday 03:00
Bangkok time - catching up after the Mac slept through it, never twice in a week, not when a verify already
ran that week, never when switched off - and a failure is alerted like the nightly backup. One verify at a
time, ever."""

import asyncio
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.audit import audit
from app.config import get_settings
from app.dbops import backups, jobs, verify
from app.monitor import scheduler as sched

TZ = ZoneInfo("Asia/Bangkok")


def at(day: int, hh: int, mm: int = 0) -> datetime:  # December 2026: the 6th and the 13th are Sundays
    return datetime(2026, 12, day, hh, mm, tzinfo=TZ).astimezone(UTC)


class Clock:
    def __init__(self) -> None:
        self.now = at(5, 12)

    def __call__(self) -> datetime:
        return self.now


def make(
    engine: Engine, clock: Clock, ran: list[datetime], state: str = "ok", message: str = ""
) -> sched.Scheduler:
    def weekly() -> jobs.Job:
        ran.append(clock.now)
        job = jobs.new("verify", "nightly-x", by="test")
        job.steps.append(
            jobs.Step("rows", "จำนวนแถวทุกตารางตรงกับตอน backup", "fail", "assets: backup 3 แถว, กู้ได้ 2 แถว")
        )
        return job.finish(state == "ok", message)

    return sched.Scheduler(lambda: Session(engine), clock=clock, verify=weekly)


def walk(s: sched.Scheduler, clock: Clock, times: list[datetime]) -> None:
    async def go() -> None:
        for t in times:
            clock.now = t
            s.start_weekly_verify()
            if s.verify_task is not None:
                await s.verify_task

    asyncio.run(go())


@pytest.fixture(autouse=True)
def switched_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "weekly_verify_enabled", True)


def test_once_a_week_from_sunday_three_in_the_morning(engine: Engine) -> None:
    clock, ran = Clock(), []
    s = make(engine, clock, ran)
    walk(
        s,
        clock,
        [at(5, 23), at(6, 2, 59), at(6, 3, 0), at(6, 3, 1), at(7, 10), at(12, 23), at(13, 3, 0), at(13, 4)],
    )
    assert ran == [at(5, 23), at(6, 3, 0), at(13, 3, 0)]  # the first: last week's, never verified


def test_catches_up_after_the_mac_slept_through_sunday(engine: Engine) -> None:
    clock, ran = Clock(), []
    s = make(engine, clock, ran)
    walk(s, clock, [at(6, 1), at(8, 9, 15), at(8, 9, 16), at(12, 22)])
    assert ran == [at(6, 1), at(8, 9, 15)]  # 6th 01:00 is still last week's (from Sunday 29/11 03:00)


def test_not_when_a_verify_already_ran_this_week(engine: Engine, db: Session) -> None:
    """The button (or another monitor) verified after Sunday 03:00: that is this week's."""
    clock, ran = Clock(), []
    s = make(engine, clock, ran)
    audit(db, "backup_verify", "backups", row_id="manual-x", diff={"state": "ok"})
    db.flush()
    db.execute(text("UPDATE audit_log SET at = :t WHERE action = 'backup_verify'"), {"t": at(6, 9)})
    db.commit()
    walk(s, clock, [at(7, 8)])
    assert ran == []
    walk(s, clock, [at(13, 3)])  # one before Sunday 03:00 is last week's
    assert ran == [at(13, 3)]


def test_switched_off_it_never_runs(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "weekly_verify_enabled", False)
    clock, ran = Clock(), []
    s = make(engine, clock, ran)
    walk(s, clock, [at(6, 3), at(7, 3), at(13, 3)])
    assert ran == []


def test_a_failed_verify_is_alerted_but_a_busy_one_is_not(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    sent: list[tuple[str, str, list[tuple[str, str]]]] = []
    monkeypatch.setattr(
        sched.notify,
        "queue_message",
        lambda db, event, subject, facts, link, now: sent.append((event, subject, facts)) or [],
    )
    clock, ran = Clock(), []
    walk(make(engine, clock, ran, "failed", "backup นี้ใช้กู้คืนไม่ได้"), clock, [at(6, 3)])
    assert len(sent) == 1
    event, subject, facts = sent[0]
    assert event == "reminder" and "ตรวจ backup รายสัปดาห์ไม่ผ่าน" in subject
    assert ("backup", "nightly-x") in facts and any("กู้ได้ 2 แถว" in v for _, v in facts)
    walk(make(engine, clock, ran, "failed", verify.BUSY), clock, [at(13, 3)])
    assert len(sent) == 1  # another verify held the lock: nothing wrong with the backup


def test_no_backup_at_all_is_alerted(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[str] = []
    monkeypatch.setattr(
        sched.notify, "queue_message", lambda db, event, subject, facts, link, now: sent.append(subject) or []
    )
    monkeypatch.setattr(backups, "listing", lambda: [])
    clock = Clock()
    s = sched.Scheduler(lambda: Session(engine), clock=clock)
    walk(s, clock, [at(6, 3)])
    assert sent and "ตรวจ backup รายสัปดาห์ไม่ผ่าน" in sent[0]


def test_one_verify_at_a_time(engine: Engine) -> None:
    """Every verify takes the same lock: the button, the weekly run and a second monitor never share the
    temporary database."""
    with engine.connect() as held:
        assert held.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": verify.LOCK_KEY})
        job = verify.run(engine.url, "nightly-x", jobs.new("verify", "nightly-x").id)
        assert job.state == "failed" and job.message == verify.BUSY
        held.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": verify.LOCK_KEY})
