"""pg_dump and pg_restore connect the way the app does: no GSSAPI encryption attempt.

Homebrew's libpq tries GSSAPI first; on a Mac that knows a Kerberos realm (a company AD) that try can
hang 30 s before falling back — every backup, every check and every restore. The app's driver never tries it.
"""

from sqlalchemy.engine import make_url

from app.dbops import backups


def test_no_gssapi_try_and_the_password_by_environment(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.delenv("PGGSSENCMODE", raising=False)
    env = backups.pg_env(make_url("postgresql+psycopg://u:s3cret@localhost:5432/db"))
    assert env["PGGSSENCMODE"] == "disable" and env["PGPASSWORD"] == "s3cret"
    assert "PGPASSWORD" not in backups.pg_env(make_url("postgresql+psycopg://u@localhost/db"))


def test_an_explicit_choice_is_kept(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("PGGSSENCMODE", "prefer")
    assert backups.pg_env(make_url("postgresql+psycopg://u@localhost/db"))["PGGSSENCMODE"] == "prefer"


def test_pg_tools_come_from_pg_bin_dir_then_path_then_known_installs(monkeypatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    tool = tmp_path / "pg_dump"
    tool.write_text("#!/bin/sh\n")
    tool.chmod(0o755)
    monkeypatch.setenv("PG_BIN_DIR", str(tmp_path))
    assert backups.pg_tool("pg_dump") == str(tool)
    monkeypatch.delenv("PG_BIN_DIR")
    monkeypatch.setenv("PATH", str(tmp_path))
    assert backups.pg_tool("pg_dump") == str(tool)
    monkeypatch.setenv("PATH", "")
    monkeypatch.setattr(backups, "PG_DIRS", [tmp_path])  # Homebrew keg / Debian when not on PATH
    assert backups.pg_tool("pg_dump") == str(tool)
    monkeypatch.setattr(backups, "PG_DIRS", [])
    assert backups.pg_tool("pg_dump") == "pg_dump"  # the error then names the tool, not a Mac path
