"""Verify a backup: intact, restorable, complete — then leave nothing behind.

1. the dump's sha256 matches its manifest;
2. it restores (pg_restore) into a temporary database `<database>_verify`;
3. every table there has exactly the rows the manifest counted at backup time;
4. the temporary database is dropped — always, whatever failed.

Database names come from our own URL and fixed suffixes, never from a request (needs CREATEDB).
"""

import subprocess
import time
import uuid
from typing import IO, cast

from sqlalchemy import URL, Connection, Engine, create_engine, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app import crypto
from app.audit import audit
from app.db import NO_GSS
from app.dbops import backups, jobs

PG_RESTORE = backups.pg_tool("pg_restore")
SUFFIX = "_verify"
# Session advisory lock: one verify at a time - the button, the weekly run and a second monitor process all
# restore into the same `<database>_verify`.
LOCK_KEY = 534_001
BUSY = "มีการตรวจ backup อื่นทำอยู่ — ลองใหม่เมื่อเสร็จ"


def verify_name(database: str) -> str:
    return f"{database}{SUFFIX}"


def engine_for(url: URL, database: str | None = None, autocommit: bool = False) -> Engine:
    u = url.set(database=database) if database else url
    iso = "AUTOCOMMIT" if autocommit else None
    return create_engine(u, poolclass=NullPool, isolation_level=iso, connect_args=NO_GSS)


def _ident(e: Engine, name: str) -> str:
    return e.dialect.identifier_preparer.quote(name)


# Only client sessions: an autovacuum worker runs as the bootstrap superuser, and our non-superuser role
# may not end it ("permission denied to terminate process", now and then, when pg_terminate_backend or
# DROP ... WITH (FORCE) met one). RENAME and a plain DROP DATABASE end autovacuum workers by themselves.
END_CLIENTS = (
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"
    " WHERE datname = :d AND pid <> pg_backend_pid() AND backend_type = 'client backend'"
)


def drop(c: Connection, name: str) -> None:
    """Drop a database, ending its client sessions first (instead of WITH (FORCE), see END_CLIENTS)."""
    c.execute(text(END_CLIENTS), {"d": name})
    c.execute(text(f"DROP DATABASE IF EXISTS {c.dialect.identifier_preparer.quote(name)}"))


def create_db(url: URL, name: str) -> None:
    """A fresh empty database (any leftover of the same name from a crash is dropped first)."""
    e = engine_for(url, autocommit=True)
    try:
        with e.connect() as c:
            drop(c, name)
            c.execute(text(f"CREATE DATABASE {_ident(e, name)}"))
    finally:
        e.dispose()


def drop_db(url: URL, name: str) -> None:
    e = engine_for(url, autocommit=True)
    try:
        with e.connect() as c:
            drop(c, name)
    finally:
        e.dispose()


def restore_into(url: URL, name: str, b: backups.Backup) -> str | None:
    """pg_restore a backup into database `name` (fed on stdin, decrypted on the way when encrypted).
    Returns the error text, or None when it worked."""
    args = [
        PG_RESTORE,
        "--no-owner",
        "--no-privileges",
        "--no-comments",
        "--exit-on-error",
        f"--dbname={name}",
    ]
    if url.host:
        args.append(f"--host={url.host}")
    if url.port:
        args.append(f"--port={url.port}")
    if url.username:
        args.append(f"--username={url.username}")
    env = backups.pg_env(url)
    try:
        # no shell; every argument comes from our settings
        with subprocess.Popen(args, env=env, stdin=subprocess.PIPE, stderr=subprocess.PIPE) as p:  # noqa: S603
            stdin, stderr = cast(IO[bytes], p.stdin), cast(IO[bytes], p.stderr)  # set: both are PIPE
            try:
                for part in backups.open_dump(b):
                    stdin.write(part)
            except BrokenPipeError:
                pass  # pg_restore stopped early: its exit code and stderr say why
            except crypto.DecryptError as e:
                p.kill()
                return f"ถอดรหัสไฟล์ backup ไม่ได้: {e}"
            finally:
                stdin.close()
            err = stderr.read()
            code = p.wait(timeout=1800)
    except (OSError, subprocess.TimeoutExpired) as e:
        return str(e)
    return None if code == 0 else err.decode(errors="replace")[-800:]


def counts_in(url: URL, name: str) -> dict[str, int]:
    e = engine_for(url, database=name)
    try:
        with e.connect() as c:
            return backups.table_counts(c)
    finally:
        e.dispose()


def differences(expected: dict[str, int], got: dict[str, int]) -> list[str]:
    out = []
    for t in sorted(set(expected) | set(got)):
        if expected.get(t) != got.get(t):
            out.append(f"{t}: backup {expected.get(t, '—')} แถว, กู้ได้ {got.get(t, '—')} แถว")
    return out


def record(url: URL, action: str, backup_id: str, user_id: uuid.UUID | None, diff: dict[str, object]) -> None:
    e = engine_for(url)
    try:
        with Session(e) as s:
            audit(s, action, "backups", row_id=backup_id, user_id=user_id, diff=diff)
            s.commit()
    finally:
        e.dispose()


def check_into(url: URL, b: backups.Backup, name: str, job: jobs.Job) -> float | None:
    """Steps 1–3 into database `name` (restore runs them too, before any swap). Returns how many seconds the
    restore took (D3.4: RTO evidence), or None when a step failed."""
    s = job.step("sha256", "ไฟล์ไม่ถูกแก้ไข (sha256 ตรงกับตอน backup)")
    dump = backups.folder() / b.file
    if not dump.exists() or backups.sha256_of(dump) != b.sha256:
        job.done(s, "fail", "ไฟล์ backup ถูกแก้ไขหรือหายไป — ห้ามใช้ไฟล์นี้กู้คืน")
        return None
    job.done(s)
    s = job.step("restore", "กู้ลงฐานข้อมูลใหม่ได้")
    start = time.monotonic()
    create_db(url, name)
    err = restore_into(url, name, b)
    took = time.monotonic() - start
    if err:
        job.done(s, "fail", err)
        return None
    job.done(s, detail=f"{name} · {took:.1f} วินาที ({b.size / 1024 / 1024:.1f} MB)")
    s = job.step("rows", "จำนวนแถวทุกตารางตรงกับตอน backup")
    diffs = differences(b.row_counts, counts_in(url, name))
    if diffs:
        job.done(s, "fail", " · ".join(diffs[:6]))
        return None
    job.done(s, detail=f"{len(b.row_counts)} ตาราง, {sum(b.row_counts.values()):,} แถว")
    return took


def timing(b: backups.Backup, restore_seconds: float | None, start: float) -> dict[str, object]:
    """What the audit row keeps of a verify or restore for the BCP page (§53.4)."""
    return {
        "size_bytes": b.size,
        "restore_seconds": round(restore_seconds, 2) if restore_seconds is not None else None,
        "total_seconds": round(time.monotonic() - start, 2),
    }


def run(url: URL, backup_id: str, job_id: str, user_id: uuid.UUID | None = None) -> jobs.Job:
    job = jobs.get(job_id)
    e = engine_for(url)
    try:
        with e.connect() as held:  # closing the connection releases the lock, whatever happens
            if not held.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": LOCK_KEY}):
                return job.finish(False, BUSY)
            return _run(url, backup_id, job, user_id)
    finally:
        e.dispose()


def _run(url: URL, backup_id: str, job: jobs.Job, user_id: uuid.UUID | None) -> jobs.Job:
    try:
        b = backups.get(backup_id)
    except backups.NotFound:
        return job.finish(False, "ไม่พบ backup นี้")
    name = verify_name(url.database or "")
    start = time.monotonic()
    took: float | None = None
    try:
        took = check_into(url, b, name, job)
    except Exception as e:  # report every failure on the page, then re-raise for the log
        job.finish(False, f"ตรวจไม่สำเร็จ: {type(e).__name__}")
        raise
    finally:
        s = job.step("cleanup", "ลบฐานข้อมูลชั่วคราว")
        try:
            drop_db(url, name)
            job.done(s)
        except Exception as e:  # noqa: BLE001 — say so; the next verify drops it again
            job.done(s, "warn", f"ลบไม่สำเร็จ ({type(e).__name__}) — จะถูกลบเมื่อตรวจครั้งถัดไป")
    # the audit row first: once the job says it is done, everything about it is written
    ok = took is not None
    diff = {"job": job.id, "state": "ok" if ok else "failed", **timing(b, took, start)}
    record(url, "backup_verify", b.id, user_id, diff)
    job.finish(ok, "backup นี้ใช้กู้คืนได้" if ok else "backup นี้ใช้กู้คืนไม่ได้")
    return job
