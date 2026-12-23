"""Uploaded files on disk: encrypted when there is a key file, served decrypted through the API.
Files written before the key file stay readable as they are (`files encrypt-existing` turns them over)."""

import io
import os
from collections.abc import Iterator, Mapping
from pathlib import Path

from fastapi.responses import FileResponse, Response, StreamingResponse

from app import crypto, filecrypt


def write(target: Path, data: bytes) -> None:
    """Write through a temporary file and rename: never a half-written upload."""
    tmp = target.with_suffix(target.suffix + ".part")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as fh:
        if crypto.keyring() is None:
            fh.write(data)
        else:
            filecrypt.encrypt_stream(io.BytesIO(data), fh)
    os.replace(tmp, target)


def _encrypted(path: Path) -> bool:
    with path.open("rb") as f:
        return filecrypt.is_encrypted(f.read(filecrypt.HEADER))


def chunks(path: Path) -> Iterator[bytes]:
    with path.open("rb") as f:
        if filecrypt.is_encrypted(f.read(filecrypt.HEADER)):
            f.seek(0)
            yield from filecrypt.decrypt_iter(f)
        else:
            f.seek(0)
            yield from iter(lambda: f.read(1 << 16), b"")


def read(path: Path) -> bytes:
    return b"".join(chunks(path))


def response(path: Path, media_type: str, headers: Mapping[str, str]) -> Response:
    if not _encrypted(path):
        return FileResponse(path, media_type=media_type, headers=dict(headers))
    return StreamingResponse(chunks(path), media_type=media_type, headers=dict(headers))
