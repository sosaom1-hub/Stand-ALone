"""Files encrypted at rest: a random key per file, sealed by the active data key.

Layout: header (72 bytes) = b"VKF1" + key id (1) + wrap nonce (12) + sealed file key (32 + 16 tag)
+ nonce prefix (7); then chunks of up to 64 KiB, each AES-GCM with nonce = prefix + chunk number (4) + last
flag (1) and the prefix as associated data. Dropping, reordering or changing any chunk fails to open.
A key change rewrites only the header (`rewrap_file`); the chunks do not depend on it.
"""

import os
from collections.abc import Iterator
from pathlib import Path
from typing import IO

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app import crypto
from app.dbops import seal

MAGIC = b"VKF1"
PREFIX = 7
HEADER = len(MAGIC) + 1 + 12 + 48 + PREFIX
CHUNK, TAG = seal.CHUNK, seal.TAG
LABEL = "itops-file-v1"


def is_encrypted(head: bytes) -> bool:
    return head[: len(MAGIC)] == MAGIC and len(head) >= HEADER


def _ring() -> tuple[int, dict[int, bytes]]:
    ring = crypto.keyring()
    if ring is None:
        raise crypto.KeyFileError("ยังไม่มีไฟล์ key: รัน `python -m app.dbops keys init` ก่อน")
    return ring


def _seal_key(file_key: bytes) -> bytes:
    active, keys = _ring()
    nonce = os.urandom(12)
    kek = crypto.derive(keys[active], LABEL)
    return MAGIC + bytes([active]) + nonce + AESGCM(kek).encrypt(nonce, file_key, MAGIC + bytes([active]))


def _open_key(header: bytes) -> bytes:
    if not is_encrypted(header):
        raise crypto.DecryptError("not an encrypted file")
    kid = header[len(MAGIC)]
    keys = _ring()[1]
    if kid not in keys:
        raise crypto.DecryptError(f"key {kid} is not in the key file")
    nonce, sealed = header[5:17], header[17:65]
    try:
        return AESGCM(crypto.derive(keys[kid], LABEL)).decrypt(nonce, sealed, MAGIC + bytes([kid]))
    except InvalidTag as e:
        raise crypto.DecryptError("cannot open the file key") from e


def encrypt_stream(src: IO[bytes], dst: IO[bytes]) -> None:
    file_key, prefix = os.urandom(32), os.urandom(PREFIX)
    dst.write(_seal_key(file_key) + prefix)
    seal.encrypt_chunks(src, dst, file_key, prefix)


def decrypt_iter(src: IO[bytes]) -> Iterator[bytes]:
    """The plain bytes chunk by chunk; raises DecryptError at the first chunk that does not open."""
    header = src.read(HEADER)
    try:
        yield from seal.decrypt_chunks(src, _open_key(header), header[-PREFIX:])
    except seal.OpenError as e:
        raise crypto.DecryptError(str(e)) from e


def key_id_of(path: Path) -> int | None:
    with path.open("rb") as f:
        head = f.read(HEADER)
    return head[len(MAGIC)] if is_encrypted(head) else None


def rewrap_file(path: Path) -> bool:
    """Seal the file key again with the active key; False when it already is (or the file is plain)."""
    with path.open("r+b") as f:
        header = f.read(HEADER)
        if not is_encrypted(header) or header[len(MAGIC)] == _ring()[0]:
            return False
        new = _seal_key(_open_key(header)) + header[-PREFIX:]
        f.seek(0)
        f.write(new)  # shortcut: the 72-byte header is rewritten in place; a crash mid-write needs the backup
    return True
