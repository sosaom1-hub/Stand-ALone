"""Small secrets kept in the database, encrypted.

AES-256-GCM; the key is derived with HKDF-SHA256 and a per-purpose label, so each use has its own key.
- With a key file: `VK` + version 1 + key id + nonce (12) + ciphertext, from the file's active key;
  the header is authenticated too. Older keys in the file stay readable until retired.
- Without one, and for values from before it: nonce + ciphertext from SECRET_KEY.
A pg_dump holds only ciphertext; a value no key opens raises DecryptError and the caller asks for the
secret again — nothing crashes.
"""

import base64
import json
import os
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.config import Settings, get_settings

NONCE = 12
MAGIC = b"VK\x01"  # + key id: the key file's format
HEAD = len(MAGIC) + 1


class DecryptError(Exception):
    """The secret cannot be read with this key (SECRET_KEY changed, another label, or damaged)."""


class KeyFileError(Exception):
    """The key file is unreadable, malformed, or readable by others in production."""


_rings: dict[tuple[str, int], tuple[int, dict[int, bytes]]] = {}


def keyring(settings: Settings | None = None) -> tuple[int, dict[int, bytes]] | None:
    """(active id, {id: 32-byte key}) from KEYS_FILE, re-read when it changes; None when there is none."""
    s = settings or get_settings()
    path = Path(s.keys_file)
    try:
        st = path.stat()
    except FileNotFoundError:
        return None
    if s.app_env == "production" and st.st_mode & 0o137:
        raise KeyFileError(f"ไฟล์ key {path} เปิดกว้างเกินไป: ตั้งสิทธิ์เป็น 640 (chmod 640)")
    at = (str(path), st.st_mtime_ns)
    if at not in _rings:
        try:
            d = json.loads(path.read_text())
            keys = {int(i): base64.b64decode(k, validate=True) for i, k in d["keys"].items()}
            active = int(d["active"])
        except (OSError, ValueError, KeyError, TypeError) as e:
            raise KeyFileError(f"อ่านไฟล์ key {path} ไม่ได้") from e
        if active not in keys or any(len(k) != 32 or not 0 < i < 256 for i, k in keys.items()):
            raise KeyFileError(f"ไฟล์ key {path} ไม่ถูกต้อง: ต้องมี key ที่ active และทุก key ยาว 32 bytes")
        _rings.clear()
        _rings[at] = (active, keys)
    return _rings[at]


def derive(material: bytes, label: str) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=label.encode()).derive(material)


def _key(label: str, secret_key: str | None) -> bytes:
    return derive((secret_key if secret_key is not None else get_settings().secret_key).encode(), label)


def key_id(blob: bytes) -> int | None:
    """The key-file key a value was written with; None for the SECRET_KEY format."""
    return blob[len(MAGIC)] if blob[: len(MAGIC)] == MAGIC and len(blob) > HEAD + NONCE else None


def encrypt(plain: str, label: str, *, secret_key: str | None = None) -> bytes:
    ring = keyring() if secret_key is None else None
    nonce = os.urandom(NONCE)
    if ring is None:
        return nonce + AESGCM(_key(label, secret_key)).encrypt(nonce, plain.encode(), label.encode())
    active, keys = ring
    head = MAGIC + bytes([active])
    return (
        head
        + nonce
        + AESGCM(derive(keys[active], label)).encrypt(nonce, plain.encode(), label.encode() + head)
    )


def decrypt(blob: bytes, label: str, *, secret_key: str | None = None) -> str:
    kid = key_id(blob) if secret_key is None else None
    if kid is not None:
        ring = keyring()
        if ring is not None and kid in ring[1]:
            head, nonce = blob[:HEAD], blob[HEAD : HEAD + NONCE]
            try:
                return (
                    AESGCM(derive(ring[1][kid], label))
                    .decrypt(nonce, blob[HEAD + NONCE :], label.encode() + head)
                    .decode()
                )
            except (InvalidTag, UnicodeDecodeError):
                pass  # an old SECRET_KEY value that happens to start like the header: try that way below
    if len(blob) <= NONCE:
        raise DecryptError("too short")
    try:
        return AESGCM(_key(label, secret_key)).decrypt(blob[:NONCE], blob[NONCE:], label.encode()).decode()
    except (InvalidTag, UnicodeDecodeError) as e:
        raise DecryptError("cannot decrypt") from e
