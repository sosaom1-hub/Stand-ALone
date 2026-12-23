"""SPEC §29.2 (SK.3): files in 64 KiB chunks under a per-file key; a key change rewrites the header."""

import base64
import io
import json
import os
from pathlib import Path

import pytest

from app import crypto, filecrypt
from app.config import get_settings


@pytest.fixture
def keyfile(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    p = tmp_path / "keys.json"
    monkeypatch.setattr(get_settings(), "keys_file", p)
    monkeypatch.setattr(get_settings(), "app_env", "development")
    set_keys(p, 1, [1])
    return p


def set_keys(p: Path, active: int, ids: list[int], keep: dict[int, bytes] | None = None) -> None:
    keys = {i: (keep or {}).get(i) or os.urandom(32) for i in ids}
    p.write_text(
        json.dumps(
            {"active": active, "keys": {str(i): base64.b64encode(k).decode() for i, k in keys.items()}}
        )
    )


def seal(data: bytes) -> bytes:
    out = io.BytesIO()
    filecrypt.encrypt_stream(io.BytesIO(data), out)
    return out.getvalue()


def opened(blob: bytes) -> bytes:
    return b"".join(filecrypt.decrypt_iter(io.BytesIO(blob)))


@pytest.mark.parametrize("size", [0, 1, filecrypt.CHUNK, filecrypt.CHUNK + 1, 3 * filecrypt.CHUNK + 17])
def test_every_size_comes_back_byte_for_byte(keyfile: Path, size: int) -> None:
    data = os.urandom(size)
    blob = seal(data)
    assert filecrypt.is_encrypted(blob)
    if size >= 64:
        assert data[:64] not in blob
    assert opened(blob) == data


def test_cut_swapped_or_changed_files_do_not_open(keyfile: Path) -> None:
    data = os.urandom(2 * filecrypt.CHUNK + 5)
    blob = seal(data)
    chunk = filecrypt.CHUNK + filecrypt.TAG
    h = filecrypt.HEADER
    cut = blob[: h + chunk]  # the last chunks dropped
    swapped = blob[:h] + blob[h + chunk : h + 2 * chunk] + blob[h : h + chunk] + blob[h + 2 * chunk :]
    flipped = blob[:-1] + bytes([blob[-1] ^ 1])
    for bad in (cut, swapped, flipped, blob[:h]):
        with pytest.raises(crypto.DecryptError):
            opened(bad)


def test_rewrap_moves_the_header_to_the_active_key_only(keyfile: Path, tmp_path: Path) -> None:
    f = tmp_path / "scan.pdf"
    f.write_bytes(seal(b"%PDF-1.7 signed form"))
    before = f.read_bytes()
    assert filecrypt.key_id_of(f) == 1
    k1 = crypto.keyring()[1][1]  # type: ignore[index]
    set_keys(keyfile, 2, [1, 2], keep={1: k1})
    assert filecrypt.rewrap_file(f) is True
    after = f.read_bytes()
    assert filecrypt.key_id_of(f) == 2 and after[filecrypt.HEADER :] == before[filecrypt.HEADER :]
    assert filecrypt.rewrap_file(f) is False  # already on the active key
    set_keys(keyfile, 2, [2], keep={2: crypto.keyring()[1][2]})  # type: ignore[index]  # key 1 retired
    assert opened(f.read_bytes()) == b"%PDF-1.7 signed form"


def test_a_plain_file_is_not_taken_for_an_encrypted_one(keyfile: Path) -> None:
    assert not filecrypt.is_encrypted(b"%PDF-1.7")
    assert not filecrypt.is_encrypted(b"")
