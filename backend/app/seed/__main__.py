"""Seed / operator commands (run on the server console).

    uv run python -m app.seed admin [--username admin] [--password]
    uv run python -m app.seed reset-password --username admin [--no-force-change]
    uv run python -m app.seed reset-mfa --username admin
    uv run python -m app.seed demo        # a sample building to try the app (skips if it exists)

`--password` prompts for the password (not echoed, never stored in files or shell history).
For scripts, SEED_PASSWORD is read instead of prompting.
"""

import argparse
import getpass
import os
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.passwords import MIN_LENGTH
from app.db import get_engine
from app.models import User
from app.seed.admin import AdminExistsError, UserNotFoundError, create_admin, reset_password


def _ask_password() -> str:
    pw = os.environ.get("SEED_PASSWORD")
    if pw:
        return pw
    pw = getpass.getpass("รหัสผ่าน: ")
    if pw != getpass.getpass("ยืนยันรหัสผ่าน: "):
        raise SystemExit("รหัสผ่านไม่ตรงกัน")
    if not pw:
        raise SystemExit("รหัสผ่านว่างไม่ได้")
    return pw


def _warn_if_weak(pw: str) -> None:
    if len(pw) < MIN_LENGTH:
        print(
            f"คำเตือน: รหัสผ่านนี้สั้นกว่า {MIN_LENGTH} ตัวอักษร — ใช้ได้เฉพาะเป็นรหัสเริ่มต้น "
            "ระบบจะบังคับให้ตั้งรหัสใหม่ที่ปลอดภัยตอนเข้าสู่ระบบครั้งแรก",
            file=sys.stderr,
        )


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.seed")
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("admin", help="create the first admin account")
    a.add_argument("--username", default="admin")
    a.add_argument("--display-name", default="ผู้ดูแลระบบ")
    a.add_argument("--password", action="store_true", help="choose the initial password (prompted)")
    r = sub.add_parser("reset-password", help="set a new initial password, unlock, sign out everywhere")
    r.add_argument("--username", default="admin")
    r.add_argument(
        "--no-force-change",
        action="store_true",
        help="keep this password permanently (don't ask to change it at next login)",
    )
    m = sub.add_parser(
        "reset-mfa", help="clear an account's 2FA (lost phone, Admin locked out); signs out everywhere"
    )
    m.add_argument("--username", default="admin")
    sub.add_parser("demo", help="a sample building, floors, rooms, a rack and devices (skips if it exists)")
    args = p.parse_args(argv)

    if args.cmd == "reset-mfa":  # the way back in when Admin's own phone is gone
        from app.services import mfa

        with Session(get_engine()) as db:
            u = db.scalar(select(User).where(User.username == args.username.strip().lower()))
            if u is None:
                print(f"ไม่พบผู้ใช้ '{args.username}'", file=sys.stderr)
                return 1
            mfa.reset(db, u, actor_id=None, via="console")
            db.commit()
        print(f"ล้างการยืนยัน 2 ขั้นของ '{args.username}' แล้ว · ปลดล็อก · ออกจากระบบทุกเครื่อง")
        print("เข้าสู่ระบบครั้งถัดไปจะได้ตั้ง Microsoft Authenticator ใหม่ (เมื่อเปิดบังคับ 2FA)")
        return 0

    if args.cmd == "demo":
        from app.seed.demo import seed_demo

        with Session(get_engine()) as db:
            made = seed_demo(db)
        print("สร้างอาคารตัวอย่างแล้ว" if made else "มีอาคารตัวอย่างอยู่แล้ว — ไม่ได้เปลี่ยน")
        return 0

    with Session(get_engine()) as db:
        if args.cmd == "admin":
            chosen = _ask_password() if args.password else None
            if chosen:
                _warn_if_weak(chosen)
            try:
                pw = create_admin(db, args.username, args.display_name, password=chosen)
            except AdminExistsError:
                print(f"ผู้ใช้ '{args.username}' มีอยู่แล้ว — ใช้คำสั่ง reset-password แทน", file=sys.stderr)
                return 1
            except ValueError as e:  # a reserved name (va-*)
                print(f"สร้างไม่ได้: {e}", file=sys.stderr)
                return 1
            print(f"สร้างผู้ดูแลระบบ '{args.username}' แล้ว")
            if not chosen:
                print(f"รหัสผ่านชั่วคราว (แสดงครั้งเดียว): {pw}")
        else:
            pw = _ask_password()
            force = not args.no_force_change
            if force:
                _warn_if_weak(pw)
            elif len(pw) < MIN_LENGTH:
                print(
                    f"คำเตือน: ใช้รหัสผ่านสั้นกว่า {MIN_LENGTH} ตัวอักษรแบบถาวร — "
                    "ควรเปลี่ยนเป็นรหัสที่ยาวกว่านี้ก่อนเปิดให้เครื่องอื่นในเครือข่ายเข้าใช้",
                    file=sys.stderr,
                )
            try:
                reset_password(db, args.username, pw, force_change=force)
            except UserNotFoundError:
                print(f"ไม่พบผู้ใช้ '{args.username}'", file=sys.stderr)
                return 1
            print(f"ตั้งรหัสผ่านใหม่ให้ '{args.username}' แล้ว · ปลดล็อกบัญชี · ออกจากระบบทุกเครื่อง")
            if not force:
                print("ใช้รหัสผ่านนี้ได้เลย ไม่ต้องเปลี่ยนตอนเข้าสู่ระบบ")
                return 0
    print("ระบบจะบังคับให้เปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
