"""Restore the whole database from a backup — never over the live database.

1. back up the current state (`pre-restore`), so the restore itself can be undone;
2. the backup's schema version must be the live one (an older schema would break the app);
3. sha256, pg_restore into `<db>_restore_<ts>`, row counts — the same checks as a verify;
4. maintenance mode: API writes get 503, monitoring pauses;
5. the swap, from the `postgres` database: stop new connections to the live one, end the open ones, rename it
   to `<db>_prev_<ts>`, rename the new one to `<db>`;
6. maintenance off. Any failure puts the live database back under its name and drops the new one.
`<db>_prev_*` copies are kept 7 days so a restore can itself be undone, then dropped.

Database names come from our own URL plus fixed suffixes and a timestamp, never from a request.
"""

import re
import time
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import URL, Connection, text

from app.dbops import backups, jobs, maintenance, verify

KEEP_PREV = timedelta(days=7)


def _q(c: Connection, name: str) -> str:
    return c.dialect.identifier_preparer.quote(name)


def _move_out(c: Connection, live: str, prev: str) -> None:
    c.execute(text(f"ALTER DATABASE {_q(c, live)} WITH ALLOW_CONNECTIONS false"))
    c.execute(text(verify.END_CLIENTS), {"d": live})
    c.execute(text(f"ALTER DATABASE {_q(c, live)} RENAME TO {_q(c, prev)}"))


def _move_in(c: Connection, new: str, live: str) -> None:
    c.execute(text(f"ALTER DATABASE {_q(c, new)} RENAME TO {_q(c, live)}"))


def _put_back(c: Connection, prev: str, live: str) -> None:
    """Undo a half-done swap: the old database returns under its own name and takes connections again."""
    exists = c.scalar(text("SELECT 1 FROM pg_database WHERE datname = :d"), {"d": prev})
    if exists:
        c.execute(text(f"ALTER DATABASE {_q(c, prev)} RENAME TO {_q(c, live)}"))
    c.execute(text(f"ALTER DATABASE {_q(c, live)} WITH ALLOW_CONNECTIONS true"))


def _schema_of(url: URL) -> str | None:
    e = verify.engine_for(url)
    try:
        with e.connect() as c:
            rev: str | None = c.scalar(text("SELECT version_num FROM alembic_version"))
            return rev
    finally:
        e.dispose()


def prune_old(url: URL, now: datetime | None = None) -> list[str]:
    """Drop `<db>_prev_<ts>` copies older than 7 days. Returns the names dropped."""
    base = url.database or ""
    pat = re.compile(rf"^{re.escape(base)}_prev_(\d{{14}})$")
    cutoff = (now or datetime.now(UTC)) - KEEP_PREV
    e = verify.engine_for(url.set(database="postgres"), autocommit=True)
    gone: list[str] = []
    try:
        with e.connect() as c:
            for name in c.scalars(text("SELECT datname FROM pg_database")):
                m = pat.match(name)
                if m and datetime.strptime(m[1], "%Y%m%d%H%M%S").replace(tzinfo=UTC) < cutoff:
                    verify.drop(c, name)
                    gone.append(name)
    finally:
        e.dispose()
    return sorted(gone)


def run(
    url: URL, backup_id: str, job_id: str, user_id: uuid.UUID | None = None, by: str | None = None
) -> jobs.Job:
    job = jobs.get(job_id)
    live = url.database or ""
    try:
        b = backups.get(backup_id)
    except backups.NotFound:
        return job.finish(False, "ไม่พบ backup นี้")
    start = time.monotonic()  # from the button to the system back: the RTO this restore took (D3.4)
    ts = f"{datetime.now(UTC):%Y%m%d%H%M%S}"
    new, prev = f"{live}_restore_{ts}", f"{live}_prev_{ts}"

    s = job.step("pre-backup", "backup สถานะปัจจุบันก่อน (ย้อนการกู้คืนได้)")
    try:
        pre = backups.create(verify.engine_for(url), "pre-restore", by=by)
    except backups.BackupFailed as e:
        job.done(s, "fail", str(e)[-300:])
        return job.finish(False, "ไม่ได้กู้คืน: backup สถานะปัจจุบันไม่สำเร็จ")
    job.done(s, detail=pre.id)

    s = job.step("schema", "โครงสร้างฐานข้อมูลรุ่นเดียวกับที่ใช้อยู่")
    now_rev = _schema_of(url)
    if b.alembic_revision != now_rev:
        job.done(s, "fail", f"backup เป็นรุ่น {b.alembic_revision or '—'} แต่ระบบใช้รุ่น {now_rev or '—'}")
        return job.finish(False, "ไม่ได้กู้คืน: backup นี้เป็นโครงสร้างคนละรุ่นกับระบบ")
    job.done(s, detail=now_rev or "")

    try:
        took = verify.check_into(url, b, new, job)
    except Exception:
        verify.drop_db(url, new)
        job.finish(False, "ไม่ได้กู้คืน: ตรวจ backup ไม่สำเร็จ")
        raise
    if took is None:
        verify.drop_db(url, new)
        return job.finish(False, "ไม่ได้กู้คืน: backup นี้ใช้กู้คืนไม่ได้ — ฐานข้อมูลเดิมไม่ถูกแตะต้อง")

    s = job.step("maintenance", "เข้าโหมดบำรุงรักษา (หยุดรับการแก้ไขชั่วคราว)")
    maintenance.on(job.id)
    job.done(s)
    s = job.step("swap", "สลับฐานข้อมูล (ฐานข้อมูลเดิมเก็บไว้ 7 วัน)")
    admin = verify.engine_for(url.set(database="postgres"), autocommit=True)
    try:
        with admin.connect() as c:
            try:
                _move_out(c, live, prev)
                _move_in(c, new, live)
            except Exception as e:  # put the live database back, whatever broke
                _put_back(c, prev, live)
                verify.drop(c, new)
                job.done(s, "fail", f"{type(e).__name__}: {e}"[:300])
                return job.finish(False, "กู้คืนไม่สำเร็จ — ฐานข้อมูลเดิมกลับมาใช้งานตามเดิมแล้ว")
            c.execute(text(f"ALTER DATABASE {_q(c, prev)} WITH ALLOW_CONNECTIONS true"))
        job.done(s, detail=f"ฐานข้อมูลเดิม → {prev}")
    finally:
        admin.dispose()
        maintenance.off()

    s = job.step("live", "ระบบกลับมาใช้งานได้")
    done: dict[str, object] = {
        "job": job.id,
        "pre_restore": pre.id,
        "previous": prev,
        **verify.timing(b, took, start),
    }
    verify.record(url, "db_restore", b.id, user_id, done)
    gone = prune_old(url)
    job.done(s, detail=("ลบสำเนาเก่าเกิน 7 วัน: " + ", ".join(gone)) if gone else "")
    return job.finish(True, "กู้คืนสำเร็จ — ทุกคนต้องเข้าสู่ระบบใหม่")
