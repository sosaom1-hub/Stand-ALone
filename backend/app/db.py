from collections.abc import Iterator
from datetime import datetime
from functools import lru_cache

from sqlalchemy import DateTime, Engine, create_engine
from sqlalchemy.orm import DeclarativeBase, Session

from app.config import get_settings

# A Mac signed in to the AD domain holds a Kerberos ticket, and libpq's default gssencmode=prefer then stalls
# ~30 s on every new TCP connection (audit 2026-12-21). The DB is local and never uses GSS.
NO_GSS = {"gssencmode": "disable"}


class Base(DeclarativeBase):
    # Every datetime column is timestamptz; the app always works in UTC.
    type_annotation_map = {datetime: DateTime(timezone=True)}


@lru_cache
def get_engine() -> Engine:
    return create_engine(
        get_settings().database_url, pool_pre_ping=True, connect_args={"connect_timeout": 5, **NO_GSS}
    )


def get_db() -> Iterator[Session]:
    with Session(get_engine()) as session:
        yield session
