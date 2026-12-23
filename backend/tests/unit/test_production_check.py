"""SPEC §30.4 (ST.1): production does not start on an unsafe setting, and says which one in Thai."""

import base64
import json
import os
from pathlib import Path

import pytest

from app.config import Settings
from app.production import problems

DB = "postgresql+psycopg://standalone_app:pw@db01.corp.example.com:5432/standalone?sslmode=verify-full&sslrootcert=/etc/itops/ca.pem"


@pytest.fixture
def good(tmp_path: Path) -> Settings:
    k = tmp_path / "keys.json"
    k.write_text(json.dumps({"active": 1, "keys": {"1": base64.b64encode(os.urandom(32)).decode()}}))
    k.chmod(0o640)
    return Settings(
        database_url=DB,
        secret_key="a" * 64,
        app_env="production",
        keys_file=k,
        cookie_secure=True,
        public_url="https://itops.corp.example.com",
        smtp_host="",
        _env_file=None,
    )  # type: ignore[call-arg]


def test_a_safe_setup_passes(good: Settings) -> None:
    assert problems(good) == []


@pytest.mark.parametrize(
    ("change", "says"),
    [
        ({"cookie_secure": False}, "COOKIE_SECURE"),
        ({"database_url": DB.split("?")[0]}, "sslmode=verify-full"),
        ({"database_url": DB.replace("verify-full", "require")}, "sslmode=verify-full"),
        ({"secret_key": "short"}, "SECRET_KEY"),
        ({"secret_key": "generate-with-openssl-rand-hex-32"}, "SECRET_KEY"),
        ({"public_url": "http://itops.corp.example.com"}, "PUBLIC_URL"),
        ({"smtp_host": "smtp.office365.com", "smtp_starttls": False}, "SMTP"),
    ],
)
def test_each_unsafe_setting_is_named(good: Settings, change: dict[str, object], says: str) -> None:
    found = problems(good.model_copy(update=change))
    assert len(found) == 1 and says in found[0]


def test_the_key_file_must_exist_and_stay_private(good: Settings) -> None:
    good.keys_file.chmod(0o644)
    assert "640" in problems(good)[0]
    good.keys_file.unlink()
    assert "keys init" in problems(good)[0]


def test_a_local_database_needs_no_tls(good: Settings) -> None:
    local = good.model_copy(
        update={"database_url": "postgresql+psycopg://standalone_app:pw@localhost/standalone"}
    )
    assert problems(local) == []
