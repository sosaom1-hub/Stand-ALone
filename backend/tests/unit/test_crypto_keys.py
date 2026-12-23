"""SPEC §29 (SK.1): a key file with numbered keys; values from before it (SECRET_KEY) stay readable."""

import base64
import json
import os
from pathlib import Path

import pytest

from app import crypto
from app.config import get_settings

LABEL = "itops-integrations-v1"


def write_keys(path: Path, active: int, ids: list[int], mode: int = 0o600) -> dict[int, bytes]:
    keys = {i: os.urandom(32) for i in ids}
    path.write_text(
        json.dumps(
            {"active": active, "keys": {str(i): base64.b64encode(k).decode() for i, k in keys.items()}}
        )
    )
    path.chmod(mode)
    return keys


@pytest.fixture
def keyfile(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    p = tmp_path / "keys.json"
    monkeypatch.setattr(get_settings(), "keys_file", p)
    monkeypatch.setattr(get_settings(), "app_env", "development")
    return p


def test_without_a_key_file_it_works_as_before(keyfile: Path) -> None:
    blob = crypto.encrypt("token", LABEL)
    assert crypto.key_id(blob) is None
    assert crypto.decrypt(blob, LABEL) == "token"


def test_new_values_use_the_active_key_and_old_ones_stay_readable(keyfile: Path) -> None:
    old = crypto.encrypt("from-secret-key", LABEL)  # no key file yet: the SECRET_KEY way
    write_keys(keyfile, active=2, ids=[1, 2])
    new = crypto.encrypt("from-key-2", LABEL)
    assert new[:4] == b"VK\x01\x02"
    assert crypto.key_id(new) == 2 and crypto.key_id(old) is None
    assert crypto.decrypt(new, LABEL) == "from-key-2"
    assert crypto.decrypt(old, LABEL) == "from-secret-key"
    with pytest.raises(crypto.DecryptError):
        crypto.decrypt(new, "itops-mfa-v1")  # each use keeps its own key


def test_a_retired_key_or_a_changed_byte_cannot_be_read(keyfile: Path) -> None:
    write_keys(keyfile, active=1, ids=[1])
    blob = crypto.encrypt("x", LABEL)
    with pytest.raises(crypto.DecryptError):
        crypto.decrypt(blob[:-1] + bytes([blob[-1] ^ 1]), LABEL)
    write_keys(keyfile, active=2, ids=[2])  # key 1 gone
    with pytest.raises(crypto.DecryptError):
        crypto.decrypt(blob, LABEL)


def test_production_refuses_a_key_file_others_can_read(
    keyfile: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    write_keys(keyfile, active=1, ids=[1], mode=0o644)
    monkeypatch.setattr(get_settings(), "app_env", "production")
    with pytest.raises(crypto.KeyFileError, match="640"):
        crypto.encrypt("x", LABEL)
    keyfile.chmod(0o640)
    assert crypto.decrypt(crypto.encrypt("x", LABEL), LABEL) == "x"


def test_a_broken_key_file_says_so(keyfile: Path) -> None:
    keyfile.write_text('{"active": 3, "keys": {"1": "AAAA"}}')
    with pytest.raises(crypto.KeyFileError):
        crypto.encrypt("x", LABEL)


def test_tests_never_use_the_live_key_file() -> None:
    """q-test-keyfile: the suite's key path is an empty temp one, never backend/var/keys.json (nor a KEYS_FILE
    set outside), so backups made in tests stay plain pg_dump. Key tests set their own path."""
    import app.config

    live = Path(app.config.__file__).resolve().parent.parent / "var" / "keys.json"
    path = Path(get_settings().keys_file)
    assert path != live and not path.exists()
