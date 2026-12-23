"""Backups sealed to a public key: the DB server holds only the public key, so neither it nor the
NAS can read what it archived; the private key stays offline until a restore.

Stand-alone (only `cryptography`): the DB server runs this file directly, without the app.
  python3 seal.py keypair /etc/itops/backup   → backup.pub (to the DB server) + backup.key (offline, 600)
  python3 seal.py seal backup.pub < in > out.sealed
  python3 seal.py open backup.key < out.sealed > in

Layout: b"VKS1" + ephemeral X25519 public key (32) + nonce prefix (7), then the chunks of `encrypt_chunks`.
The chunk format (64 KiB AES-GCM, numbered, last flagged) is shared with app/filecrypt.py.
"""

import os
import struct
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import IO

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

MAGIC = b"VKS1"
PREFIX = 7
CHUNK = 64 * 1024
TAG = 16
RAW = serialization.Encoding.Raw


class OpenError(Exception):
    """Wrong key, or the data was changed, cut or reordered."""


def _nonce(prefix: bytes, n: int, last: bool) -> bytes:
    return prefix + struct.pack(">IB", n, 1 if last else 0)


def encrypt_chunks(src: IO[bytes], dst: IO[bytes], key: bytes, prefix: bytes) -> None:
    aes, n = AESGCM(key), 0
    block = src.read(CHUNK)
    while True:
        nxt = src.read(CHUNK)
        dst.write(aes.encrypt(_nonce(prefix, n, not nxt), block, prefix))
        if not nxt:
            return
        block, n = nxt, n + 1


def decrypt_chunks(src: IO[bytes], key: bytes, prefix: bytes) -> Iterator[bytes]:
    aes, n = AESGCM(key), 0
    block = src.read(CHUNK + TAG)
    while True:
        nxt = src.read(CHUNK + TAG)
        try:
            yield aes.decrypt(_nonce(prefix, n, not nxt), block, prefix)
        except InvalidTag as e:
            raise OpenError(f"chunk {n} does not open (wrong key, changed, cut or reordered)") from e
        if not nxt:
            return
        block, n = nxt, n + 1


def keypair() -> tuple[bytes, bytes]:
    """(private, public), 32 raw bytes each."""
    k = X25519PrivateKey.generate()
    return (
        k.private_bytes(RAW, serialization.PrivateFormat.Raw, serialization.NoEncryption()),
        k.public_key().public_bytes(RAW, serialization.PublicFormat.Raw),
    )


def _file_key(shared: bytes, eph: bytes, recipient: bytes) -> bytes:
    return HKDF(hashes.SHA256(), 32, salt=None, info=b"itops-seal-v1" + eph + recipient).derive(shared)


def seal_stream(src: IO[bytes], dst: IO[bytes], public: bytes) -> None:
    eph = X25519PrivateKey.generate()
    eph_pub = eph.public_key().public_bytes(RAW, serialization.PublicFormat.Raw)
    key = _file_key(eph.exchange(X25519PublicKey.from_public_bytes(public)), eph_pub, public)
    prefix = os.urandom(PREFIX)
    dst.write(MAGIC + eph_pub + prefix)
    encrypt_chunks(src, dst, key, prefix)


def open_iter(src: IO[bytes], private: bytes) -> Iterator[bytes]:
    head = src.read(len(MAGIC) + 32 + PREFIX)
    if len(head) < len(MAGIC) + 32 + PREFIX or head[:4] != MAGIC:
        raise OpenError("not a sealed backup")
    eph_pub, prefix = head[4:36], head[36:]
    k = X25519PrivateKey.from_private_bytes(private)
    mine = k.public_key().public_bytes(RAW, serialization.PublicFormat.Raw)
    key = _file_key(k.exchange(X25519PublicKey.from_public_bytes(eph_pub)), eph_pub, mine)
    yield from decrypt_chunks(src, key, prefix)


def _main(argv: list[str]) -> int:
    if len(argv) != 2 or argv[0] not in ("keypair", "seal", "open"):
        print(__doc__, file=sys.stderr)
        return 2
    cmd, path = argv
    if cmd == "keypair":
        priv, pub = keypair()
        base = Path(path)
        Path(f"{base}.pub").write_bytes(pub)
        fd = os.open(f"{base}.key", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(priv)
        print(f"public  → {base}.pub (ใส่บน DB server)\nprivate → {base}.key (เก็บ offline แล้วลบจากเครื่องนี้)")
        return 0
    key = Path(path).read_bytes()
    if cmd == "seal":
        seal_stream(sys.stdin.buffer, sys.stdout.buffer, key)
    else:
        try:
            for part in open_iter(sys.stdin.buffer, key):
                sys.stdout.buffer.write(part)
        except OpenError as e:
            print(e, file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
