"""The data key file and the values it protects.

`keys init` makes the file · `keys status` · `keys rotate` adds a key, makes it active and rewrites every
value and file header · `keys rewrap` rewrites what is not on the active key yet (after `init`, or to finish
a stopped rotate) · `keys retire <id>` drops a key nothing uses any more · `keys export-escrow` prints the
file for the offline copy (§29.2) · `keys encrypt-files` encrypts uploads and backups from before the key
file (§31.2).
Values are rewritten with plain UPDATEs: a key change is not an edit, so it leaves no revision rows.
"""

import base64
import hashlib
import json
import os
from collections import Counter
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from sqlalchemy import Text, select, type_coerce, update
from sqlalchemy.orm import Session

from app import crypto, filecrypt
from app.audit import audit
from app.config import get_settings
from app.models import NotifySettings, Site, User
from app.models import encrypted as pii
from app.models.user import MfaChallenge

# every encrypted column and its label: a new one must be added here
COLUMNS = [
    (NotifySettings, "teams_url_enc", "itops-teams-v1"),
    (NotifySettings, "discord_url_enc", "itops-discord-v1"),
    (User, "mfa_secret_enc", "itops-mfa-v1"),
    (MfaChallenge, "pending_secret_enc", "itops-mfa-v1"),
]


# text columns holding "enc:" + base64: read and written raw, past the EncryptedText type
TEXT_COLUMNS = [
    (User, "email"),
    (Site, "contact_phone"),
    (Site, "contact_email"),
]


def _raw(model: Any, attr: str) -> Any:
    return type_coerce(getattr(model, attr), Text)


class KeyCommandError(Exception):
    pass


def _path() -> Path:
    return Path(get_settings().keys_file)


def _write(path: Path, active: int, keys: dict[int, bytes]) -> None:
    """Atomically, keeping the file's mode (600 when new)."""
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o600
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "w") as f:
        json.dump(
            {"active": active, "keys": {str(i): base64.b64encode(k).decode() for i, k in keys.items()}}, f
        )
    os.chmod(tmp, mode)
    tmp.replace(path)


def init() -> Path:
    path = _path()
    if path.exists():
        raise KeyCommandError(f"มีไฟล์ key อยู่แล้ว: {path} (ไม่เขียนทับ)")
    path.parent.mkdir(parents=True, exist_ok=True)
    _write(path, 1, {1: os.urandom(32)})
    return path


def status(db: Session) -> Counter[int | None]:
    """How many values use each key id (None = the SECRET_KEY format)."""
    n: Counter[int | None] = Counter()
    for model, attr, _ in COLUMNS:
        col = getattr(model, attr)
        for blob in db.scalars(select(col).where(col.is_not(None))):
            n[crypto.key_id(blob)] += 1
    for model, attr in TEXT_COLUMNS:
        for stored in db.scalars(select(_raw(model, attr)).where(_raw(model, attr).startswith(pii.MARK))):
            n[crypto.key_id(pii.blob(stored) or b"")] += 1
    return n


def _files() -> Iterator[Path]:
    """Every file the key file protects: uploads, import files, backup dumps (a retire must strand none)."""
    s = get_settings()
    roots = (
        (Path(s.upload_dir), "*"),
        (Path(s.import_dir), "*.xlsx"),
        (Path(s.backup_dir).expanduser(), "*.dump"),
    )
    for root, pattern in roots:
        if root.exists():
            yield from (p for p in root.rglob(pattern) if p.is_file())


def _rewrap(p: Path) -> bool:
    if not filecrypt.rewrap_file(p):
        return False
    _manifest_follows(p)
    return True


def _manifest_follows(p: Path, encrypted: bool | None = None) -> None:
    """A backup's manifest records the file's sha256 (and whether it is encrypted)."""
    m = p.with_suffix(".json")
    if p.suffix == ".dump" and m.exists():
        from app.dbops import backups

        if (b := backups._load(m)) is not None:
            b.sha256 = backups.sha256_of(p)
            if encrypted is not None:
                b.encrypted = encrypted
            backups._write_manifest(b)


def encrypt_files(db: Session) -> int:
    """Encrypt every file still plain (written before the key file). Each one is checked to decrypt to the
    same bytes before it replaces the original; a backup's manifest follows. Safe to run again."""
    if crypto.keyring() is None:
        raise KeyCommandError("ยังไม่มีไฟล์ key: รัน `keys init` ก่อน")
    done = 0
    for p in list(_files()):
        if filecrypt.key_id_of(p) is not None:
            continue
        tmp = p.with_suffix(p.suffix + ".enc")
        with p.open("rb") as src, tmp.open("wb") as dst:
            filecrypt.encrypt_stream(src, dst)
        tmp.chmod(0o600)
        with tmp.open("rb") as f:
            same = hashlib.sha256(b"".join(filecrypt.decrypt_iter(f))).digest() == _sha(p)
        if not same:  # pragma: no cover - would mean a broken key file mid-run
            tmp.unlink()
            raise KeyCommandError(f"เข้ารหัส {p.name} แล้วถอดไม่ตรง: หยุด (ไฟล์เดิมยังอยู่)")
        tmp.replace(p)
        _manifest_follows(p, encrypted=True)
        done += 1
    audit(db, "keys_encrypt_files", "keys", diff={"files": done})
    db.commit()
    return done


def _sha(p: Path) -> bytes:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.digest()


def file_status() -> Counter[int | None]:
    """Files per key id (None = not encrypted yet)."""
    return Counter(filecrypt.key_id_of(p) for p in _files())


def rewrap(db: Session) -> int:
    """Rewrite every value not on the active key; returns how many. Safe to run again."""
    ring = crypto.keyring()
    if ring is None:
        raise KeyCommandError("ยังไม่มีไฟล์ key: รัน `keys init` ก่อน")
    active = ring[0]
    done = 0
    for model, attr, label in COLUMNS:
        col = getattr(model, attr)
        pk = model.__mapper__.primary_key[0]
        for row_id, blob in db.execute(select(pk, col).where(col.is_not(None))).all():
            if crypto.key_id(blob) == active:
                continue
            new = crypto.encrypt(crypto.decrypt(blob, label), label)
            db.execute(update(model).where(pk == row_id).values({attr: new}))
            done += 1
        db.commit()  # table by table: a stop part-way loses nothing, `rewrap` carries on
    for model, attr in TEXT_COLUMNS:
        pk = model.__mapper__.primary_key[0]
        for row_id, stored in db.execute(select(pk, _raw(model, attr)).where(_raw(model, attr) != "")).all():
            if stored is None or crypto.key_id(pii.blob(stored) or b"") == active:
                continue
            sealed = pii.seal(pii.unseal(stored))  # a plain value from before the migration is sealed too
            db.execute(update(model).where(pk == row_id).values({attr: type_coerce(sealed, Text)}))
            done += 1
        db.commit()
    files = sum(_rewrap(p) for p in _files())
    done += files
    audit(db, "keys_rewrap", "keys", diff={"active": active, "values": done - files, "files": files})
    db.commit()
    return done


def rotate(db: Session) -> tuple[int, int]:
    """A new active key, then every value onto it. Returns (new id, values rewritten)."""
    ring = crypto.keyring()
    if ring is None:
        raise KeyCommandError("ยังไม่มีไฟล์ key: รัน `keys init` ก่อน")
    keys = dict(ring[1])
    new = max(keys) + 1
    if new > 255:
        raise KeyCommandError("key id ครบ 255 แล้ว: retire key เก่าก่อน")
    keys[new] = os.urandom(32)
    _write(_path(), new, keys)
    return new, rewrap(db)


def retire(db: Session, key: int) -> None:
    ring = crypto.keyring()
    if ring is None or key not in ring[1]:
        raise KeyCommandError(f"ไม่มี key {key}")
    if key == ring[0]:
        raise KeyCommandError(f"key {key} กำลังใช้งาน (active): rotate ก่อน")
    used = status(db)[key] + file_status()[key]
    if used:
        raise KeyCommandError(f"ยังมีข้อมูล {used} รายการใช้ key {key}: รัน `keys rewrap` ก่อน")
    keys = {i: k for i, k in ring[1].items() if i != key}
    _write(_path(), ring[0], keys)
    audit(db, "keys_retire", "keys", diff={"key": key})
    db.commit()


def export_escrow(db: Session, by: str) -> str:
    """The key file as text for the offline copy (paper / the company password manager): restoring is writing
    this text back to KEYS_FILE. Logged without the keys."""
    ring = crypto.keyring()
    if ring is None:
        raise KeyCommandError("ยังไม่มีไฟล์ key: รัน `keys init` ก่อน")
    audit(db, "keys_escrow", "keys", diff={"active": ring[0], "keys": sorted(ring[1]), "by": by})
    db.commit()
    return _path().read_text()
