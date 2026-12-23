"""SPEC §33 H5: a failed login leaves the password in no log record, at any level."""

import logging

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.factories import PASSWORD, make_user


def test_a_wrong_or_right_login_logs_no_password(
    client: TestClient, db: Session, caplog: pytest.LogCaptureFixture
) -> None:
    make_user(db)
    with caplog.at_level(logging.DEBUG):
        client.post("/api/v1/auth/login", json={"username": "somchai", "password": "Wr0ng-Pa55word!"})
        client.post("/api/v1/auth/login", json={"username": "somchai", "password": PASSWORD})
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert "Wr0ng-Pa55word!" not in text and PASSWORD not in text
