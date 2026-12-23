"""Admin → ฐานข้อมูล: backups and the database check. `db.admin` only (Admin)."""

import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.audit import audit
from app.auth.deps import require_perm
from app.auth.passwords import verify_password
from app.db import get_db
from app.dbops import backups, check, jobs, maintenance
from app.errors import ApiError
from app.models import User

router = APIRouter(prefix="/admin", tags=["admin-db"])
DB = Annotated[Session, Depends(get_db)]
Admin = Annotated[User, Depends(require_perm("db.admin"))]


class BackupOut(BaseModel):
    id: str
    file: str
    kind: str
    created_at: datetime
    size: int
    sha256: str
    alembic_revision: str | None
    row_counts: dict[str, int]
    starred: bool
    by: str | None


class BackupList(BaseModel):
    items: list[BackupOut]
    folder: str
    keep_days: int


class StarIn(BaseModel):
    starred: bool


class RestoreIn(BaseModel):
    confirm: str  # the backup's name, typed by hand
    password: str  # the Admin's own password, again


class CheckItem(BaseModel):
    key: str
    label: str
    status: str
    detail: str


class CheckOut(BaseModel):
    status: str
    checked_at: datetime
    items: list[CheckItem]


class StepOut(BaseModel):
    key: str
    label: str
    status: str
    detail: str
    at: str


class JobOut(BaseModel):
    id: str
    kind: str
    backup_id: str
    state: str
    created_at: datetime
    finished_at: datetime | None
    by: str | None
    message: str
    steps: list[StepOut]


def _job_out(j: jobs.Job) -> JobOut:
    return JobOut.model_validate({**j.__dict__, "steps": [s.__dict__ for s in j.steps]})


BACKEND = Path(__file__).resolve().parents[2]


def _spawn(db: Session, args: list[str]) -> None:
    """Run `python -m app.dbops …` on its own: a web request never waits for a restore. It works on the
    database this request uses (the test database in tests), whatever the settings say."""
    url = db.get_bind().engine.url.render_as_string(hide_password=False)
    env = {**os.environ, "DATABASE_URL": url, "BACKUP_DIR": str(backups.folder())}
    # no shell; the arguments are a fixed command, a checked backup id and our own job id
    subprocess.Popen(  # noqa: S603
        [sys.executable, "-m", "app.dbops", *args],
        cwd=BACKEND,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )


def _out(b: backups.Backup) -> BackupOut:
    return BackupOut.model_validate(b.__dict__)


def _get(bid: str) -> backups.Backup:
    try:
        return backups.get(bid)
    except backups.NotFound:
        raise ApiError(404, "NOT_FOUND", "ไม่พบ backup นี้") from None


@router.get("/backups", response_model=BackupList)
def list_backups(_: Admin) -> BackupList:
    return BackupList(
        items=[_out(b) for b in backups.listing()], folder=str(backups.folder()), keep_days=backups.KEEP_DAYS
    )


@router.post("/backups", response_model=BackupOut, status_code=201)
def backup_now(db: DB, user: Admin) -> BackupOut:
    """ "Backup ตอนนี้": pg_dump with a manifest. Takes seconds for this database's size."""
    try:
        b = backups.create(db.get_bind().engine, "manual", by=user.display_name)
    except backups.BackupFailed:
        raise ApiError(500, "BACKUP_FAILED", "สำรองฐานข้อมูลไม่สำเร็จ — ดู log ของ server") from None
    audit(db, "backup", "backups", row_id=b.id, user_id=user.id, diff={"size": b.size, "sha256": b.sha256})
    db.commit()
    return _out(b)


@router.post("/backups/{backup_id}/star", response_model=BackupOut)
def star_backup(backup_id: str, body: StarIn, db: DB, user: Admin) -> BackupOut:
    """A starred backup is kept past the 30 days."""
    _get(backup_id)
    b = backups.star(backup_id, body.starred)
    audit(db, "backup_star", "backups", row_id=b.id, user_id=user.id, diff={"starred": body.starred})
    db.commit()
    return _out(b)


@router.post("/db/check", response_model=CheckOut)
def db_check(db: DB, user: Admin) -> dict[str, Any]:
    with db.get_bind().engine.connect() as c:
        report = check.run(c)
    audit(db, "db_check", "database", user_id=user.id, diff={"status": report["status"]})
    db.commit()
    return report


@router.post("/backups/{backup_id}/verify", response_model=JobOut, status_code=202)
def verify_backup(backup_id: str, db: DB, user: Admin) -> JobOut:
    """ "ตรวจ backup": sha256 → restore into a temporary database → row counts → drop it. Follow the job."""
    b = _get(backup_id)
    job = jobs.new("verify", b.id, by=user.display_name)
    audit(db, "backup_verify_start", "backups", row_id=b.id, user_id=user.id, diff={"job": job.id})
    db.commit()
    _spawn(db, ["verify", b.id, "--job", job.id, "--user", str(user.id)])
    return _job_out(job)


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: str, _: Admin) -> JobOut:
    try:
        return _job_out(jobs.get(job_id))
    except jobs.NotFound:
        raise ApiError(404, "NOT_FOUND", "ไม่พบงานนี้") from None


@router.post("/backups/{backup_id}/restore", response_model=JobOut, status_code=202)
def restore_backup(backup_id: str, body: RestoreIn, db: DB, user: Admin) -> JobOut:
    """ "กู้คืน": the whole database from this backup. Typed name + password; backed up first; never in place."""
    b = _get(backup_id)
    if body.confirm.strip() != b.id:
        raise ApiError(422, "CONFIRM_MISMATCH", "พิมพ์ชื่อ backup ให้ตรงทุกตัวอักษรเพื่อยืนยัน")
    if not user.password_hash or not verify_password(user.password_hash, body.password):
        audit(db, "db_restore_refused", "backups", row_id=b.id, user_id=user.id, diff={"reason": "password"})
        db.commit()
        raise ApiError(403, "BAD_PASSWORD", "รหัสผ่านไม่ถูกต้อง")
    if maintenance.current() is not None:
        raise ApiError(409, "BUSY", "มีการกู้คืนอยู่แล้ว รอให้เสร็จก่อน")
    uid, name = user.id, user.display_name
    job = jobs.new("restore", b.id, by=name)
    audit(db, "db_restore_start", "backups", row_id=b.id, user_id=uid, diff={"job": job.id})
    db.commit()
    db.close()  # this request's connection must not hold the database the restore will rename
    _spawn(db, ["restore", b.id, "--job", job.id, "--user", str(uid), "--by", name])
    return _job_out(job)
