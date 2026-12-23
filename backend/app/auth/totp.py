"""TOTP (RFC 6238) with the standard library: SHA-1, 6 digits, 30-second steps — what every authenticator app,
Microsoft Authenticator included, reads from an `otpauth://` QR code.

`match` accepts one step of clock drift either way and never the same step twice (replay), compared in
constant time.
"""

import base64
import hashlib
import hmac
import secrets
import struct
from datetime import datetime
from urllib.parse import quote, urlencode

import segno

from app.config import get_settings

ISSUER = get_settings().app_name  # the name shown in Microsoft Authenticator (APP_NAME in .env)
PERIOD = 30
DIGITS = 6
DRIFT = 1


def new_secret() -> str:
    """160 random bits, base32 without padding (the length RFC 4226 recommends)."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _key(secret_b32: str) -> bytes:
    return base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8), casefold=True)


def step_of(now: datetime) -> int:
    return int(now.timestamp()) // PERIOD


def code_at(secret_b32: str, step: int, digits: int = DIGITS) -> str:
    mac = hmac.new(_key(secret_b32), struct.pack(">Q", step), hashlib.sha1).digest()
    off = mac[-1] & 0x0F
    n = struct.unpack(">I", mac[off : off + 4])[0] & 0x7FFFFFFF
    return str(n % 10**digits).zfill(digits)


def match(secret_b32: str, code: str, now: datetime, *, last_step: int | None) -> int | None:
    """The step `code` belongs to (now ±1), or None. A step at or before `last_step` was used already."""
    if len(code) != DIGITS or not code.isdigit():
        return None
    step = step_of(now)
    found = None
    for s in range(step - DRIFT, step + DRIFT + 1):
        ok = hmac.compare_digest(code_at(secret_b32, s), code)
        if ok and (last_step is None or s > last_step) and found is None:
            found = s
    return found


def otpauth_uri(secret_b32: str, account: str) -> str:
    label = quote(f"{ISSUER}:{account}", safe=":")
    query = urlencode(
        {"secret": secret_b32, "issuer": ISSUER, "algorithm": "SHA1", "digits": DIGITS, "period": PERIOD}
    )
    return f"otpauth://totp/{label}?{query}"


def qr_svg(uri: str) -> str:
    """The QR as a bare <svg> (no XML declaration, no inline style: the page's CSP forbids it).

    A viewBox and no width/height (`omitsize`): the page shows it in a smaller box, and a fixed-size SVG
    is cut to its top-left corner there instead of scaled — one finder pattern of three, which no app reads.
    """
    qr = segno.make(uri, error="m")
    return str(qr.svg_inline(scale=4, border=2, dark="#000", light="#fff", omitsize=True))
