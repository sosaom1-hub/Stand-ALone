from alembic import command
from sqlalchemy import Engine, inspect

from app.db import Base
from tests.conftest import alembic_config


def test_upgrade_downgrade_roundtrip(engine: Engine, test_db_url: str) -> None:
    cfg = alembic_config(test_db_url)
    command.downgrade(cfg, "base")
    assert inspect(engine).get_table_names() == ["alembic_version"]
    command.upgrade(cfg, "head")
    assert set(Base.metadata.tables) <= set(inspect(engine).get_table_names())


def test_every_model_table_is_reset_between_tests() -> None:
    from tests.tables import TABLES

    assert set(Base.metadata.tables) - {"asset_types"} == set(TABLES)  # asset_types: seed rows, kept
