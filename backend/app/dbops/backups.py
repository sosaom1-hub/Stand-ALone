"""pg_dump backups with a manifest beside each file.

`<id>.dump` (pg_dump custom format, owner-only) + `<id>.json`: when, what kind, who, size, sha256, the
alembic revision, and the row count of every table. The counts come from the same snapshot pg_dump
uses (`pg_export_snapshot`), so a later verify can compare them exactly even if people kept working.

Ids are `<kind>-YYYYmmdd-HHMMSS-<6 hex>`; anything else is "not found", so an id can never point
outside the backup folder. Nightly runs prune files older than 30 days unless starred.
"""

import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
from collections.abc import Iterator
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import IO, Any, cast

from sqlalchemy import Connection, Engine, text

from app import crypto, filecrypt
from app.config import get_settings

# where PostgreSQL 16 puts its tools when they are not on PATH (Homebrew's keg is not linked; Debian/Ubuntu)
PG_DIRS = [Path("/opt/homebrew/opt/postgresql@16/bin"), Path("/usr/lib/postgresql/16/bin")]


def pg_tool(name: str) -> str:
    """pg_dump / pg_restore: from PG_BIN_DIR if set, else PATH, else a known PostgreSQL 16 install.
    Falls back to the bare name, so a missing tool fails with its own name rather than a Mac path."""
    if os.environ.get("PG_BIN_DIR"):
        return str(Path(os.environ["PG_BIN_DIR"]) / name)
    found = shutil.which(name) or next((str(d / name) for d in PG_DIRS if (d / name).is_file()), None)
    return found or name


PG_DUMP = pg_tool("pg_dump")


def pg_env(url: Any) -> dict[str, str]:
    """The environment for pg_dump / pg_restore: the password by environment (never on the command line),
    and no GSSAPI encryption attempt unless one is set — Homebrew's libpq tries it first, and on a Mac that
    knows a Kerberos realm that try hangs 30 s before falling back. The app's own driver never tries it."""
    env = dict(os.environ)
    env.setdefault("PGGSSENCMODE", "disable")
    if url.password:
        env["PGPASSWORD"] = str(url.password)
    return env


KINDS = ("manual", "nightly", "pre-import", "pre-restore")
ID_RE = re.compile(r"^(manual|nightly|pre-import|pre-restore)-\d{8}-\d{6}-[0-9a-f]{6}$")
KEEP_DAYS = 30


class BackupFailed(Exception):
    pass


class NotFound(Exception):
    pass


@dataclass
class Backup:
    id: str
    file: str
    kind: str
    created_at: str
    size: int
    sha256: str
    alembic_revision: str | None
    row_counts: dict[str, int] = field(default_factory=dict)
    starred: bool = False
    by: str | None = None
    encrypted: bool = False  # under the data key file; sha256 is of the file as stored

    @property
    def at(self) -> datetime:
        return datetime.fromisoformat(self.created_at)


def folder() -> Path:
    d = Path(get_settings().backup_dir).expanduser()
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    return d


def _write_manifest(b: Backup) -> None:
    path = folder() / f"{b.id}.json"
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(asdict(b), ensure_ascii=False, indent=2))
    tmp.chmod(0o600)
    tmp.replace(path)  # never a half-written manifest


def sha256_of(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def table_counts(c: Connection) -> dict[str, int]:
    """Rows in every table of the app's schema (the names come from the catalog, quoted)."""
    q = c.dialect.identifier_preparer.quote
    tables = c.scalars(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).all()
    return {t: int(c.scalar(text(f"SELECT count(*) FROM {q(t)}")) or 0) for t in tables}  # noqa: S608


def _dump_encrypted(args: list[str], env: dict[str, str], dump: Path) -> subprocess.CompletedProcess[bytes]:
    """pg_dump to stdout, encrypted as it streams."""
    with subprocess.Popen(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as p:  # noqa: S603
        out, errs = cast(IO[bytes], p.stdout), cast(IO[bytes], p.stderr)  # set: both are PIPE
        with dump.open("wb") as f:
            filecrypt.encrypt_stream(out, f)
        err = errs.read()  # shortcut: read after stdout; pg_dump writes only short errors there
        code = p.wait(timeout=600)
    return subprocess.CompletedProcess(args, code, b"", err)


def open_dump(b: Backup) -> Iterator[bytes]:
    """The dump's plain bytes, decrypted when it is encrypted."""
    path = folder() / b.file
    with path.open("rb") as f:
        if b.encrypted:
            yield from filecrypt.decrypt_iter(f)
        else:
            yield from iter(lambda: f.read(1 << 20), b"")


def create(engine: Engine, kind: str, by: str | None = None) -> Backup:
    if kind not in KINDS:
        raise ValueError(kind)
    now = datetime.now(UTC)
    bid = f"{kind}-{now:%Y%m%d-%H%M%S}-{secrets.token_hex(3)}"
    dump = folder() / f"{bid}.dump"
    url = engine.url
    # with a key file the dump streams straight into the encrypted file: nothing readable touches the disk
    encrypted = crypto.keyring() is not None
    args = [PG_DUMP, "--format=custom", "--no-owner", f"--dbname={url.database}"]
    if not encrypted:
        args.append(f"--file={dump}")
    if url.host:
        args.append(f"--host={url.host}")
    if url.port:
        args.append(f"--port={url.port}")
    if url.username:
        args.append(f"--username={url.username}")
    env = pg_env(url)
    try:
        with engine.connect().execution_options(isolation_level="REPEATABLE READ") as c, c.begin():
            snap = c.scalar(text("SELECT pg_export_snapshot()"))
            rev = c.scalar(text("SELECT version_num FROM alembic_version"))
            counts = table_counts(c)
            old = os.umask(0o077)
            try:
                # no shell; arguments come from our settings and DB URL, never from a request
                if encrypted:
                    done = _dump_encrypted([*args, f"--snapshot={snap}"], env, dump)
                else:
                    done = subprocess.run(  # noqa: S603
                        [*args, f"--snapshot={snap}"], env=env, capture_output=True, timeout=600, check=False
                    )
            finally:
                os.umask(old)
    except (OSError, subprocess.TimeoutExpired) as e:
        dump.unlink(missing_ok=True)
        raise BackupFailed(str(e)) from None
    if done.returncode != 0 or not dump.exists():
        dump.unlink(missing_ok=True)
        raise BackupFailed(done.stderr.decode(errors="replace")[-500:])
    dump.chmod(0o600)
    b = Backup(
        id=bid,
        file=dump.name,
        kind=kind,
        created_at=now.isoformat(),
        size=dump.stat().st_size,
        sha256=sha256_of(dump),
        alembic_revision=rev,
        row_counts=counts,
        by=by,
        encrypted=encrypted,
    )
    _write_manifest(b)
    return b


def _load(p: Path) -> Backup | None:
    try:
        data: dict[str, Any] = json.loads(p.read_text())
        b = Backup(**{k: data[k] for k in Backup.__dataclass_fields__ if k in data})
    except (OSError, ValueError, TypeError, KeyError):
        return None
    # the manifest names its own files: they must be the expected two, in this folder
    return b if ID_RE.match(b.id) and p.stem == b.id and b.file == f"{b.id}.dump" else None


def listing() -> list[Backup]:
    out = [b for p in folder().glob("*.json") if (b := _load(p)) is not None]
    return sorted(out, key=lambda b: (b.created_at, b.id), reverse=True)


def get(bid: str) -> Backup:
    if not ID_RE.match(bid):
        raise NotFound(bid)
    b = _load(folder() / f"{bid}.json")
    if b is None:
        raise NotFound(bid)
    return b


def star(bid: str, on: bool) -> Backup:
    b = get(bid)
    b.starred = on
    _write_manifest(b)
    return b


def prune(now: datetime | None = None, keep_days: int = KEEP_DAYS) -> list[str]:
    """Remove backups older than `keep_days` that nobody starred. Returns the ids removed."""
    cutoff = (now or datetime.now(UTC)) - timedelta(days=keep_days)
    gone: list[str] = []
    for b in listing():
        if b.starred or b.at >= cutoff:
            continue
        (folder() / b.file).unlink(missing_ok=True)
        (folder() / f"{b.id}.json").unlink(missing_ok=True)
        gone.append(b.id)
    return sorted(gone)
