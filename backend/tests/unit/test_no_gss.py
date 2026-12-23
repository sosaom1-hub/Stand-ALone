"""Every engine turns off libpq's GSS attempt: a domain Kerberos ticket stalls new connections ~30 s."""

from typing import Any

import pytest
from sqlalchemy.engine import make_url

from app import db
from app.dbops import verify


def _capture(monkeypatch: pytest.MonkeyPatch, module: Any) -> dict[str, Any]:
    seen: dict[str, Any] = {}
    monkeypatch.setattr(module, "create_engine", lambda *a, **k: seen.update(k))
    return seen


def test_the_app_engine_disables_gss(monkeypatch: pytest.MonkeyPatch) -> None:
    seen = _capture(monkeypatch, db)
    db.get_engine.cache_clear()
    try:
        db.get_engine()
    finally:
        db.get_engine.cache_clear()
    assert seen["connect_args"]["gssencmode"] == "disable"


def test_the_backup_verify_engine_disables_gss(monkeypatch: pytest.MonkeyPatch) -> None:
    seen = _capture(monkeypatch, verify)
    verify.engine_for(make_url("postgresql+psycopg://u@localhost/x"))
    assert seen["connect_args"]["gssencmode"] == "disable"
