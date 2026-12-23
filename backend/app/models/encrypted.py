"""Personal data no page searches by, encrypted in its column.

Stored as text "enc:" + base64 of `app.crypto` ciphertext (key file key, or SECRET_KEY before one exists).
The ORM and Pydantic see plain strings; `psql` sees only the marker and base64. Values written before the
column was encrypted (no marker) read as they are, until the migration turns them over.
"""

import base64
from typing import Any

from sqlalchemy import Text
from sqlalchemy.types import TypeDecorator

from app import crypto

MARK = "enc:"
LABEL = "itops-pii-v1"


def seal(value: str) -> str:
    return MARK + base64.b64encode(crypto.encrypt(value, LABEL)).decode()


def unseal(stored: str) -> str:
    return crypto.decrypt(base64.b64decode(stored[len(MARK) :]), LABEL) if stored.startswith(MARK) else stored


def blob(stored: str) -> bytes | None:
    """The raw ciphertext (for `keys status/rewrap`); None when the value is not encrypted."""
    return base64.b64decode(stored[len(MARK) :]) if stored.startswith(MARK) else None


class EncryptedText(TypeDecorator[str]):
    impl = Text
    cache_ok = True

    def process_bind_param(self, value: Any, dialect: Any) -> str | None:
        # empty stays empty: "no phone given" is not worth hiding, and keeps server defaults ("") valid
        return value if value is None or value == "" else seal(str(value))

    def process_result_value(self, value: Any, dialect: Any) -> str | None:
        return None if value is None else unseal(value)

    @property
    def python_type(self) -> type[str]:
        return str
