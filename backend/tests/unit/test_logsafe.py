"""SPEC §33 H5: nothing that looks like a password, token or cookie reaches a log."""

import logging

import pytest

from app.logsafe import install, redact


@pytest.mark.parametrize(
    "text",
    [
        "GET /api/v1/x?token=abc123SECRET&page=2",
        'body {"password": "abc123SECRET"}',
        "Authorization: Bearer abc123SECRET",
        "cookie: itops_session=abc123SECRET; theme=dark",
        "smtp password=abc123SECRET",
        "https://discord.com/api/webhooks/123/abc123SECRET",
    ],
)
def test_secrets_are_cut(text: str) -> None:
    out = redact(text)
    assert "abc123SECRET" not in out and "***" in out


def test_ordinary_text_is_left_alone() -> None:
    assert redact("GET /api/v1/assets?page=2 200") == "GET /api/v1/assets?page=2 200"


def test_installed_filter_keeps_uvicorn_style_args(caplog: pytest.LogCaptureFixture) -> None:
    install()
    install()  # twice is harmless
    log = logging.getLogger("uvicorn.access")
    with caplog.at_level(logging.INFO):
        log.info('%s - "%s %s HTTP/%s" %d', "10.0.0.5", "GET", "/api/v1/x?token=abc123SECRET", "1.1", 200)
    rec = caplog.records[-1]
    assert isinstance(rec.args, tuple) and len(rec.args) == 5  # uvicorn's formatter unpacks them
    assert "abc123SECRET" not in rec.getMessage() and "10.0.0.5" in rec.getMessage()
