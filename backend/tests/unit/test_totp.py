"""SPEC §19.6, §19.10: TOTP (RFC 6238) computed with the standard library."""

import base64
import re
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest

from app.auth import totp

# RFC 6238 Appendix B, SHA-1: the seed is "12345678901234567890"; 8-digit codes, last 6 digits are ours
SEED = base64.b32encode(b"12345678901234567890").decode()
VECTORS = [
    (59, "94287082"),
    (1111111109, "07081804"),
    (1111111111, "14050471"),
    (1234567890, "89005924"),
    (2000000000, "69279037"),
    (20000000000, "65353130"),
]


@pytest.mark.parametrize(("t", "code"), VECTORS)
def test_rfc_6238_vectors(t: int, code: str) -> None:
    assert totp.code_at(SEED, t // 30, digits=8) == code
    assert totp.code_at(SEED, t // 30) == code[-6:]


def test_a_code_from_the_step_before_or_after_still_counts() -> None:
    now = datetime(2026, 11, 18, 9, 0, 15, tzinfo=UTC)
    step = totp.step_of(now)
    for s in (step - 1, step, step + 1):
        assert totp.match(SEED, totp.code_at(SEED, s), now, last_step=None) == s
    assert totp.match(SEED, totp.code_at(SEED, step - 2), now, last_step=None) is None
    assert totp.match(SEED, totp.code_at(SEED, step + 2), now, last_step=None) is None


def test_a_code_already_used_is_refused() -> None:
    now = datetime(2026, 11, 18, 9, 0, 15, tzinfo=UTC)
    step = totp.step_of(now)
    code = totp.code_at(SEED, step)
    assert totp.match(SEED, code, now, last_step=step) is None  # replay
    assert totp.match(SEED, totp.code_at(SEED, step - 1), now + timedelta(seconds=1), last_step=step) is None
    assert totp.match(SEED, totp.code_at(SEED, step + 1), now, last_step=step) == step + 1


def test_junk_never_matches() -> None:
    now = datetime(2026, 11, 18, 9, 0, 15, tzinfo=UTC)
    for bad in ("", "12345", "1234567", "abcdef", " 123456"):
        assert totp.match(SEED, bad, now, last_step=None) is None


def test_a_new_secret_and_its_otpauth_uri() -> None:
    s = totp.new_secret()
    assert re.fullmatch(r"[A-Z2-7]{32}", s)  # 160 bits, base32 without padding
    assert totp.new_secret() != s
    u = urlparse(totp.otpauth_uri(s, "somchai"))
    assert (u.scheme, u.netloc, u.path) == ("otpauth", "totp", "/Stand-ALone%20IT%20Ops:somchai")
    q = parse_qs(u.query)
    assert q == {
        "secret": [s],
        "issuer": ["Stand-ALone IT Ops"],
        "algorithm": ["SHA1"],
        "digits": ["6"],
        "period": ["30"],
    }


def test_the_qr_is_plain_svg() -> None:
    svg = totp.qr_svg(totp.otpauth_uri(totp.new_secret(), "somchai"))
    assert svg.startswith("<svg") and svg.rstrip().endswith("</svg>")
    assert "<script" not in svg and "style=" not in svg  # strict CSP: no inline style


def test_the_qr_scales_to_whatever_box_the_page_gives_it() -> None:
    """A fixed size with no viewBox is cut off, not scaled, in a smaller box: the app saw one corner only."""
    svg = totp.qr_svg(totp.otpauth_uri(totp.new_secret(), "somchai"))
    root = svg[: svg.index(">")]
    assert 'viewBox="0 0 ' in root and "width=" not in root and "height=" not in root
