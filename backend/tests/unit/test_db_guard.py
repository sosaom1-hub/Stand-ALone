"""The conftest guard: under pytest, the app's own engine and settings reach only a *_test database."""

from app.config import get_settings
from app.db import get_engine


def test_get_engine_points_at_the_test_database() -> None:
    eng = get_engine()
    assert eng.url.database is not None and eng.url.database.endswith("_test")
    assert get_settings().database_url == get_settings().test_database_url


def test_a_cli_main_inside_pytest_gets_the_test_database() -> None:
    from app.dbops import __main__ as dbops  # the module a test once ran against the live database

    assert dbops.get_engine().url.database == get_engine().url.database
