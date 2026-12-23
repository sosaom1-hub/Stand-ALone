"""SPEC §31.5 (AR.8): WAL and base backups sealed to a public key; the offline private key opens."""

import io
import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.dbops import seal


def sealed(data: bytes, pub: bytes) -> bytes:
    out = io.BytesIO()
    seal.seal_stream(io.BytesIO(data), out, pub)
    return out.getvalue()


@pytest.mark.parametrize("size", [0, 5, seal.CHUNK, 2 * seal.CHUNK + 3])
def test_only_the_private_key_opens_it(size: int) -> None:
    priv, pub = seal.keypair()
    data = os.urandom(size)
    blob = sealed(data, pub)
    assert blob[:4] == b"VKS1" and (size < 32 or data[:32] not in blob)
    assert b"".join(seal.open_iter(io.BytesIO(blob), priv)) == data
    other, _ = seal.keypair()
    with pytest.raises(seal.OpenError):
        b"".join(seal.open_iter(io.BytesIO(blob), other))


def test_a_cut_or_changed_backup_does_not_open() -> None:
    priv, pub = seal.keypair()
    blob = sealed(os.urandom(2 * seal.CHUNK), pub)
    for bad in (blob[: -seal.TAG - 1], blob[:-1] + bytes([blob[-1] ^ 1]), b"VKS1" + blob[4:40]):
        with pytest.raises(seal.OpenError):
            b"".join(seal.open_iter(io.BytesIO(bad), priv))


def test_the_command_line_the_db_server_runs(tmp_path: Path) -> None:
    script = Path(seal.__file__)

    def run(*a: str, stdin: bytes = b"") -> subprocess.CompletedProcess[bytes]:
        cmd = [sys.executable, "-I", str(script), *a]
        return subprocess.run(cmd, input=stdin, capture_output=True, check=True)  # noqa: S603

    out = run("keypair", str(tmp_path / "backup")).stdout
    assert b"private" in out
    assert (tmp_path / "backup.pub").exists() and (tmp_path / "backup.key").stat().st_mode & 0o777 == 0o600
    wal = os.urandom(70_000)
    s = run("seal", str(tmp_path / "backup.pub"), stdin=wal).stdout
    assert run("open", str(tmp_path / "backup.key"), stdin=s).stdout == wal
