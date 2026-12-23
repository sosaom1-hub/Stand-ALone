"""Database jobs in their own process.

`python -m app.dbops backup [--kind nightly] [--prune]` — what deploy/backup.sh runs every night.
`python -m app.dbops verify <backup id> --job <job id> [--user <id>]` — started by the "ตรวจ backup" button.
`python -m app.dbops restore <backup id> --job <job id> [--user <id>] [--by <name>]` — "กู้คืน" (Admin).
`python -m app.dbops keys init|status|rewrap|rotate|retire <id>` — the data key file.
`python -m app.dbops va-accounts --until <yyyy-mm-dd> [--roles a,b] | --expire` — VA test accounts
; staging only: refused when APP_ENV=production unless --allow-production (ask the user first).
"""

import argparse
import getpass
import sys
import uuid
from datetime import date

from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_engine
from app.dbops import backups, keys, restore, va, verify


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.dbops")
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("backup", help="pg_dump the database with a manifest")
    b.add_argument("--kind", choices=["manual", "nightly"], default="manual")
    b.add_argument(
        "--prune",
        action="store_true",
        help=f"then remove unstarred backups older than {backups.KEEP_DAYS} days",
    )
    v = sub.add_parser("verify", help="restore a backup into a temporary database and count its rows")
    v.add_argument("backup_id")
    v.add_argument("--job", required=True)
    v.add_argument("--user", type=uuid.UUID, default=None)
    r = sub.add_parser(
        "restore", help="restore the whole database from a backup (via a new database + rename)"
    )
    r.add_argument("backup_id")
    r.add_argument("--job", required=True)
    r.add_argument("--user", type=uuid.UUID, default=None)
    r.add_argument("--by", default=None)
    k = sub.add_parser("keys", help="the data key file: init, status, rewrap, rotate, retire <id>")
    k.add_argument(
        "action", choices=["init", "status", "rewrap", "rotate", "retire", "export-escrow", "encrypt-files"]
    )
    k.add_argument("key", nargs="?", type=int)
    t = sub.add_parser("va-accounts", help="time-limited va-<role> accounts for a VA test (staging)")
    when = t.add_mutually_exclusive_group(required=True)
    when.add_argument("--until", type=date.fromisoformat, help="last day (Bangkok), at most 30 days ahead")
    when.add_argument("--expire", action="store_true", help="close every va-* account now")
    t.add_argument("--roles", default="", help="comma list; default: one per role")
    t.add_argument("--allow-production", action="store_true", help="only with the user's OK")
    a = p.parse_args(argv)
    if a.cmd == "va-accounts":
        return _va(a)
    if a.cmd == "keys":
        return _keys(a.action, a.key)
    if a.cmd == "restore":
        rjob = restore.run(make_url(get_settings().database_url), a.backup_id, a.job, a.user, a.by)
        took = next((s.detail for s in rjob.steps if s.key == "restore" and s.status == "ok"), "")
        print(f"restore {a.backup_id}: {rjob.state}" + (f" · restore {took}" if took else ""))
        return 0 if rjob.state == "ok" else 1
    if a.cmd == "verify":
        job = verify.run(make_url(get_settings().database_url), a.backup_id, a.job, a.user)
        took = next((s.detail for s in job.steps if s.key == "restore" and s.status == "ok"), "")
        print(f"verify {a.backup_id}: {job.state}" + (f" · restore {took}" if took else ""))
        return 0 if job.state == "ok" else 1
    if a.cmd == "backup":
        try:
            made = backups.create(get_engine(), a.kind, by=None)
        except backups.BackupFailed as e:
            print(f"backup failed: {e}", file=sys.stderr)
            return 1
        print(
            f"backup {made.id}: {made.size:,} bytes, sha256 {made.sha256[:12]}, rev {made.alembic_revision}"
        )
        if a.prune:
            for gone in backups.prune():
                print(f"pruned {gone}")
    return 0


def _va(a: argparse.Namespace) -> int:
    if get_settings().app_env == "production" and not a.allow_production and not a.expire:
        print("va-accounts: APP_ENV=production - VA runs on staging; ask the user, then add "
              "--allow-production", file=sys.stderr)  # fmt: skip
        return 2
    with Session(get_engine()) as db:
        if a.expire:
            for name in va.expire(db):
                print(f"expired {name}")
            return 0
        try:
            made = va.create(db, a.until, [r for r in a.roles.split(",") if r] or None)
        except ValueError as e:
            print(f"va-accounts: {e}", file=sys.stderr)
            return 2
    for name, password in made.items():  # shown once: hand them to the tester, they are not kept anywhere
        print(f"{name}\t{password}")
    return 0


def _keys(action: str, key: int | None) -> int:
    try:
        if action == "init":
            print(f"สร้างไฟล์ key แล้ว: {keys.init()} — เก็บสำเนาไว้ offline ก่อนใช้งานจริง")
            return 0
        with Session(get_engine()) as db:
            if action == "status":
                for kid, n in sorted(keys.status(db).items(), key=lambda x: x[0] or 0):
                    print(f"ค่าลับ · {'SECRET_KEY (แบบเดิม)' if kid is None else f'key {kid}'}: {n} รายการ")
                for kid, n in sorted(keys.file_status().items(), key=lambda x: x[0] or 0):
                    print(f"ไฟล์ · {'ยังไม่เข้ารหัส' if kid is None else f'key {kid}'}: {n} ไฟล์")
            elif action == "encrypt-files":
                print(f"เข้ารหัสไฟล์เดิมแล้ว {keys.encrypt_files(db)} ไฟล์")
            elif action == "export-escrow":
                if input("พิมพ์ key ทั้งหมดออกหน้าจอเพื่อเก็บ offline — พิมพ์ YES เพื่อยืนยัน: ") != "YES":
                    return 1
                print(keys.export_escrow(db, by=getpass.getuser()))
                print("กู้คืน: บันทึกข้อความด้านบนเป็นไฟล์ KEYS_FILE (chmod 640)")
            elif action == "rewrap":
                print(f"เขียนใหม่ด้วย key ที่ active: {keys.rewrap(db)} รายการ")
            elif action == "rotate":
                new, n = keys.rotate(db)
                print(f"key {new} active แล้ว · เขียนใหม่ {n} รายการ — เก็บสำเนาไฟล์ key ใหม่ไว้ offline")
            elif key is None:
                print("ระบุเลข key ที่จะ retire", file=sys.stderr)
                return 2
            else:
                keys.retire(db, key)
                print(f"retire key {key} แล้ว")
    except keys.KeyCommandError as e:
        print(e, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
