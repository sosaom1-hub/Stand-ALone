"""The monitoring loop: probe every enabled check of a live asset once per its interval, store the result,
update the asset's status, and refresh the heartbeat. Runs in its own process (`python -m app.monitor`).

Safety: a check is never probed more often than its `interval_s` (≥ 30 s, enforced by the DB too),
only the one configured target is contacted, and first runs are spread out
so a restart doesn't ping everything at once.
"""

import asyncio
import contextlib
import logging
import os
import random
import socket
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, cast

from sqlalchemy import delete, func, select
from sqlalchemy.engine import CursorResult, make_url
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_engine
from app.dbops import backups, jobs, maintenance, verify
from app.models import Asset, AuditLog, CheckResult, MonitorCheck, NotifyOutbox
from app.monitor.probes import ProbeResult
from app.monitor.runner import CheckSpec, run_probe
from app.services import metrics, notify
from app.services import status as status_svc
from app.services.pdf import TZ

log = logging.getLogger("app.monitor")

HEARTBEAT_EVERY_S = 10
HOUSEKEEP_EVERY = timedelta(hours=1)  # hourly rollups + 30-day purge of raw results
TICK_S = 1.0
NIGHTLY_AT = time(1, 0)  # local time (TIMEZONE): the nightly backup (q-nightly-backup)
VERIFY_AT = time(3, 0)  # local time (TIMEZONE), Sundays: verify the newest backup (q-bcp-weekly-verify)
CONCURRENCY = 32

Probe = Callable[[CheckSpec], Awaitable[ProbeResult]]


def nightly_backup() -> backups.Backup:
    """`python -m app.dbops backup --kind nightly --prune`, run by the monitor (launchd: no ~/Desktop)."""
    made = backups.create(get_engine(), "nightly")
    for gone in backups.prune():
        log.info("pruned backup %s", gone)
    return made


def weekly_verify() -> jobs.Job:
    """The "ตรวจ backup" button on the newest backup: same job file, same `backup_verify` audit row."""
    newest = backups.listing()
    if not newest:
        raise RuntimeError("ไม่มี backup ให้ตรวจ")
    job = jobs.new("verify", newest[0].id, by="ระบบ (รายสัปดาห์)")
    return verify.run(make_url(get_settings().database_url), newest[0].id, job.id)


def _spread(interval: int) -> float:
    """Delay before a check's first run, so a restart doesn't fire every probe in the same second."""
    return random.uniform(0, min(interval, 30))  # noqa: S311 — scheduling, not security


OUTBOX_KEEP = timedelta(days=90)  # finished notify_outbox rows are kept this long


class Scheduler:
    def __init__(
        self,
        session_factory: Callable[[], Session],
        *,
        probe: Probe = run_probe,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
        jitter: Callable[[int], float] = _spread,
        concurrency: int = CONCURRENCY,
        backup: Callable[[], backups.Backup] = nightly_backup,
        verify: Callable[[], jobs.Job] = weekly_verify,
    ) -> None:
        self._sessions = session_factory
        self._probe = probe
        self._clock = clock
        self._jitter = jitter
        self._concurrency = concurrency
        self._due: dict[uuid.UUID, datetime] = {}
        self.started_at = clock()
        self.check_count = 0
        self._housekeeping: asyncio.Task[None] | None = None
        self._backup = backup
        self._backup_day: date | None = None  # the Bangkok day whose nightly backup was made, found or tried
        self.nightly_task: asyncio.Task[None] | None = None
        self._verify = verify
        self._verify_week: date | None = None  # the Sunday whose weekly verify was done, found or tried
        self.verify_task: asyncio.Task[None] | None = None

    def _load(self) -> list[tuple[uuid.UUID, uuid.UUID, CheckSpec, int]]:
        with self._sessions() as db:
            rows = db.scalars(
                select(MonitorCheck)
                .join(Asset, Asset.id == MonitorCheck.asset_id)
                .where(MonitorCheck.enabled, Asset.deleted_at.is_(None))
            ).all()
            return [
                (c.id, c.asset_id, CheckSpec(c.kind, c.target, c.port, c.path, c.timeout_ms), c.interval_s)
                for c in rows
            ]

    def _save(self, check_id: uuid.UUID, asset_id: uuid.UUID, r: ProbeResult) -> None:
        now = self._clock()
        with self._sessions() as db:
            db.add(
                CheckResult(
                    check_id=check_id, at=now, ok=r.ok, latency_ms=r.latency_ms, detail=r.detail[:500]
                )
            )
            db.commit()
            status_svc.recompute(db, asset_id, now=now)

    async def _one(
        self, sem: asyncio.Semaphore, check_id: uuid.UUID, asset_id: uuid.UUID, spec: CheckSpec
    ) -> None:
        async with sem:
            try:
                r = await self._probe(spec)
            except Exception as e:  # a probe bug must not stop the loop
                log.exception("probe crashed for check %s", check_id)
                r = ProbeResult(False, None, f"ตรวจไม่ได้: {type(e).__name__}")
        try:
            await asyncio.to_thread(self._save, check_id, asset_id, r)
        except Exception:
            log.exception("could not save the result of check %s", check_id)

    async def run_once(self) -> int:
        """Probe the checks that are due. Returns how many were probed."""
        now = self._clock()
        checks = await asyncio.to_thread(self._load)
        self.check_count = len(checks)
        live = {c[0] for c in checks}
        for gone in set(self._due) - live:
            del self._due[gone]
        due: list[tuple[uuid.UUID, uuid.UUID, CheckSpec]] = []
        for check_id, asset_id, spec, interval in checks:
            if check_id not in self._due:
                self._due[check_id] = now + timedelta(seconds=self._jitter(interval))
            if now >= self._due[check_id]:
                due.append((check_id, asset_id, spec))
                self._due[check_id] = now + timedelta(seconds=interval)
        if due:
            sem = asyncio.Semaphore(self._concurrency)
            await asyncio.gather(*(self._one(sem, *d) for d in due))
        return len(due)

    async def send_mail(self) -> None:
        """Alerts by email (Phase 8): send what the outbox holds that is due."""

        def _run() -> dict[str, int]:
            with self._sessions() as db:
                return notify.deliver(db, self._clock())

        done = await asyncio.to_thread(_run)
        if done["sent"] or done["failed"]:
            log.info("alert mail: %(sent)d sent, %(failed)d given up", done)

    async def heartbeat(self) -> None:
        def _beat() -> None:
            with self._sessions() as db:
                status_svc.beat(
                    db,
                    pid=os.getpid(),
                    host=socket.gethostname(),
                    started_at=self.started_at,
                    checks=self.check_count,
                    now=self._clock(),
                )

        await asyncio.to_thread(_beat)

    def _start_housekeep(self) -> None:
        """Housekeep in the background (~10 sections): probes and heartbeat never wait. Never two at once."""
        if self._housekeeping is not None and not self._housekeeping.done():
            log.warning("housekeeping still running; skipping this start")
            return
        self._housekeeping = asyncio.create_task(self._housekeep_logged())

    async def _housekeep_logged(self) -> None:
        try:
            done = await self.housekeep()
            if done["rolled_hours"] or done["purged"]:
                log.info("rolled up %(rolled_hours)d hour(s), purged %(purged)d old result(s)", done)
        except Exception:
            log.exception("housekeeping failed")

    def start_nightly(self) -> None:
        """From 01:00 Bangkok time, once a day: the first tick after it (also after the Mac slept through
        it), unless that day already has a nightly backup on disk. One try a day: a failure alerts instead of
        retrying."""
        now = self._clock().astimezone(TZ)
        if now.time() < NIGHTLY_AT or self._backup_day == now.date():
            return
        if self.nightly_task is not None and not self.nightly_task.done():
            return
        self._backup_day = now.date()
        if any(b.kind == "nightly" and b.at.astimezone(TZ).date() == now.date() for b in backups.listing()):
            return
        self.nightly_task = asyncio.create_task(self._nightly())

    async def _nightly(self) -> None:
        try:
            b = await asyncio.to_thread(self._backup)  # pg_dump takes a while: the probes go on meanwhile
            log.info("nightly backup %s: %s bytes", b.id, f"{b.size:,}")
        except Exception as e:
            log.exception("nightly backup failed")
            why = str(e)[:300] or type(e).__name__

            def _alert() -> None:
                with self._sessions() as db:
                    when = self._clock().astimezone(TZ)
                    facts = [("เวลา", f"{when:%d/%m/%Y %H:%M}"), ("สาเหตุ", why)]
                    notify.queue_message(
                        db, "reminder", "สำรองฐานข้อมูลประจำคืนไม่สำเร็จ", facts, None, self._clock()
                    )
                    db.commit()

            try:
                await asyncio.to_thread(_alert)
            except Exception:
                log.exception("alerting the failed nightly backup failed")

    def start_weekly_verify(self) -> None:
        """From Sunday 03:00 Bangkok time (or whenever the Mac wakes after it) verify the newest backup,
        unless a verify already ran since then (the button counts). One try a week: a failure alerts."""
        if not get_settings().weekly_verify_enabled:
            return
        now = self._clock().astimezone(TZ)
        sunday = now.date() - timedelta(days=(now.weekday() - 6) % 7)
        if now.date() == sunday and now.time() < VERIFY_AT:
            sunday -= timedelta(days=7)
        if self._verify_week == sunday or (self.verify_task is not None and not self.verify_task.done()):
            return
        self._verify_week = sunday
        since = datetime.combine(sunday, VERIFY_AT, TZ)
        with self._sessions() as db:
            done = db.scalar(
                select(func.count()).where(AuditLog.action == "backup_verify", AuditLog.at >= since)
            )
        if not done:
            self.verify_task = asyncio.create_task(self._weekly())

    async def _weekly(self) -> None:
        try:
            job = await asyncio.to_thread(self._verify)  # a restore takes minutes: the probes go on meanwhile
            log.info("weekly verify %s: %s", job.backup_id, job.state)
            if job.state == "ok" or job.message == verify.BUSY:  # busy: someone else is verifying right now
                return
            bad = [f"{s.label}: {s.detail}" if s.detail else s.label for s in job.steps if s.status == "fail"]
            facts = [("backup", job.backup_id), ("ผล", job.message), *(("ขั้นที่ไม่ผ่าน", b) for b in bad)]
        except Exception as e:
            log.exception("weekly verify failed")
            facts = [("สาเหตุ", str(e)[:300] or type(e).__name__)]

        def _alert() -> None:
            with self._sessions() as db:
                when = self._clock().astimezone(TZ)
                notify.queue_message(
                    db,
                    "reminder",
                    "ตรวจ backup รายสัปดาห์ไม่ผ่าน",
                    [("เวลา", f"{when:%d/%m/%Y %H:%M}"), *facts],
                    None,
                    self._clock(),
                )
                db.commit()

        try:
            await asyncio.to_thread(_alert)
        except Exception:
            log.exception("alerting the failed weekly verify failed")

    async def housekeep(self) -> dict[str, int]:
        def _run() -> dict[str, int]:
            with self._sessions() as db:
                done = metrics.housekeep(db, self._clock())
            with self._sessions() as db:  # finished mails older than 90 days go; pending ones never
                try:
                    cut = self._clock() - OUTBOX_KEEP
                    gone = delete(NotifyOutbox).where(
                        NotifyOutbox.status != "pending", NotifyOutbox.created_at < cut
                    )
                    outbox_pruned = cast("CursorResult[Any]", db.execute(gone)).rowcount
                    db.commit()
                except Exception:
                    log.exception("pruning old notify_outbox rows failed")
                    db.rollback()
                    outbox_pruned = 0
            return {**done, "outbox_pruned": outbox_pruned}

        return await asyncio.to_thread(_run)

    async def run_forever(self, stop: asyncio.Event) -> None:
        last_beat: datetime | None = None
        last_house: datetime | None = None
        while not stop.is_set():
            if maintenance.current() is not None:  # a restore is swapping the database: wait it out
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(stop.wait(), timeout=TICK_S)
                continue
            try:
                n = await self.run_once()
                if n:
                    log.info("probed %d check(s)", n)
            except Exception:
                log.exception("monitoring cycle failed; retrying")
            try:
                await self.send_mail()
            except Exception:
                log.exception("sending alert mail failed; retrying")
            if last_beat is None or self._clock() - last_beat >= timedelta(seconds=HEARTBEAT_EVERY_S):
                try:
                    await self.heartbeat()
                    last_beat = self._clock()
                except Exception:
                    log.exception("heartbeat failed")
            try:
                self.start_nightly()
            except Exception:
                log.exception("starting the nightly backup failed")
            try:
                self.start_weekly_verify()
            except Exception:
                log.exception("starting the weekly verify failed")
            if last_house is None or self._clock() - last_house >= HOUSEKEEP_EVERY:
                last_house = self._clock()  # once an hour even if it fails: never a tight retry loop
                self._start_housekeep()
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=TICK_S)
        # let work in progress finish before the process exits
        for t in (self._housekeeping, self.nightly_task, self.verify_task):
            if t is not None:
                with contextlib.suppress(Exception):
                    await t
