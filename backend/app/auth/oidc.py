"""(B): sign in with the company's Microsoft account - Entra ID OpenID Connect, auth code + PKCE.

Off unless OIDC_ENABLED and the tenant, client id, secret and redirect URI are all in .env. Microsoft
checks the password and its own MFA; this system only learns who it is and signs in an existing user
marked `auth_source = 'ad'` (an admin adds the user and picks the role - nobody is created here). No new
dependency: the ID token comes straight from the token endpoint over TLS with our client secret, so per
OIDC Core 3.1.3.7 (6) TLS stands for the signature, and we check issuer, audience, expiry and nonce
ourselves.
"""

import base64
import hashlib
import json
import secrets
import time
from typing import Any
from urllib.parse import urlencode

import httpx

from app.config import get_settings

AUTHORITY = "https://login.microsoftonline.com"
COOKIE = "itops_oidc"  # state.nonce.verifier for the 10 minutes between start and callback
COOKIE_PATH = "/api/v1/auth/oidc"
TTL = 600


def enabled() -> bool:
    s = get_settings()
    return s.oidc_enabled and all(
        (s.oidc_tenant_id, s.oidc_client_id, s.oidc_client_secret, s.oidc_redirect_uri)
    )


def _b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def start() -> tuple[str, str]:
    """The authorize URL, and what the browser keeps for the callback."""
    s = get_settings()
    state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    q = {
        "client_id": s.oidc_client_id,
        "response_type": "code",
        "redirect_uri": s.oidc_redirect_uri,
        "response_mode": "query",
        "scope": "openid profile email",
        "state": state,
        "nonce": nonce,
        "code_challenge": _b64url(hashlib.sha256(verifier.encode()).digest()),
        "code_challenge_method": "S256",
    }
    return (
        f"{AUTHORITY}/{s.oidc_tenant_id}/oauth2/v2.0/authorize?{urlencode(q)}",
        f"{state}.{nonce}.{verifier}",
    )


def exchange(code: str, verifier: str) -> dict[str, Any]:
    """The code for tokens, at Microsoft's token endpoint."""
    s = get_settings()
    r = httpx.post(
        f"{AUTHORITY}/{s.oidc_tenant_id}/oauth2/v2.0/token",
        data={
            "grant_type": "authorization_code",
            "client_id": s.oidc_client_id,
            "client_secret": s.oidc_client_secret,
            "code": code,
            "redirect_uri": s.oidc_redirect_uri,
            "code_verifier": verifier,
        },
        timeout=10,
    )
    r.raise_for_status()
    return dict(r.json())


def claims(id_token: str, nonce: str) -> dict[str, Any]:
    """The ID token's claims once they are ours: our tenant, our app, not expired, this sign-in.
    ValueError if not."""
    s = get_settings()
    part = id_token.split(".")[1]
    c: dict[str, Any] = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    if c.get("iss") != f"{AUTHORITY}/{s.oidc_tenant_id}/v2.0":
        raise ValueError("issuer")
    if c.get("aud") != s.oidc_client_id:
        raise ValueError("audience")
    if not isinstance(c.get("exp"), int) or c["exp"] < time.time():
        raise ValueError("expired")
    if not secrets.compare_digest(str(c.get("nonce", "")), nonce):
        raise ValueError("nonce")
    if c.get("tid") != s.oidc_tenant_id:
        raise ValueError("tenant")
    if not c.get("oid"):
        raise ValueError("no_oid")
    return c


# The only reasons a refused SSO sign-in is logged with: never the IdP's text or an exception's.
REASONS = frozenset(
    {
        "no_state",
        "state",
        "idp_error",
        "issuer",
        "audience",
        "expired",
        "nonce",
        "tenant",
        "no_oid",
        "token",
        "no_user",
        "ambiguous",
        "not_allowed",
    }
)


def upn(c: dict[str, Any]) -> str:
    """The full UPN (name@domain) for the first-time binding; email, preferred_username and the part
    before @ are not proof of who it is (anyone may set them, or they collide)."""
    v = str(c.get("upn") or "").strip().lower()
    return v if "@" in v else ""
