"""SPEC §46 (B): sign in with the company's Microsoft account - Entra ID OIDC, auth code + PKCE, off by
default. The IdP is mocked: nothing here talks to Microsoft. Fake people only."""

import base64
import hashlib
import json
import time
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import oidc
from app.config import get_settings
from app.models import AuditLog, User
from tests.api.test_checks import signed_in
from tests.factories import PASSWORD, make_user

API = "/api/v1/auth"
TENANT, CLIENT = "11111111-2222-3333-4444-555555555555", "client-id-test"
OID = "99999999-8888-7777-6666-555555555555"
UPN = "manee.s@corp.example"


@pytest.fixture
def sso(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    s = get_settings()
    for k, v in {
        "oidc_enabled": True,
        "oidc_tenant_id": TENANT,
        "oidc_client_id": CLIENT,
        "oidc_client_secret": "not-a-real-secret",
        "oidc_redirect_uri": "https://itops.test/api/v1/auth/oidc/callback",
    }.items():
        monkeypatch.setattr(s, k, v)
    idp: dict[str, Any] = {"claims": {}, "calls": []}

    def exchange(code: str, verifier: str) -> dict[str, Any]:  # the token endpoint, mocked
        idp["calls"].append((code, verifier))
        body = base64.urlsafe_b64encode(json.dumps(idp["claims"]).encode()).decode().rstrip("=")
        return {"id_token": f"eyJhbGciOiJSUzI1NiJ9.{body}.sig"}

    monkeypatch.setattr(oidc, "exchange", exchange)
    return idp


def _start(client: TestClient) -> dict[str, str]:
    r = client.get(f"{API}/oidc/start", follow_redirects=False)
    assert r.status_code == 302, r.text
    q = {k: v[0] for k, v in parse_qs(urlparse(r.headers["location"]).query).items()}
    assert r.headers["location"].startswith(
        f"https://login.microsoftonline.com/{TENANT}/oauth2/v2.0/authorize?"
    )
    return q


def _claims(q: dict[str, str], **kw: object) -> dict[str, object]:
    return {
        "iss": f"https://login.microsoftonline.com/{TENANT}/v2.0",
        "aud": CLIENT,
        "tid": TENANT,
        "exp": int(time.time()) + 600,
        "nonce": q["nonce"],
        "oid": OID,
        "upn": "Manee.S@corp.example",
        "preferred_username": "Manee.S@corp.example",
        **kw,
    }


def _back(client: TestClient, q: dict[str, str], **kw: str) -> Any:
    return client.get(
        f"{API}/oidc/callback", params={"code": "the-code", "state": q["state"], **kw}, follow_redirects=False
    )


def test_off_by_default(client: TestClient) -> None:
    assert client.get(f"{API}/sso").json() == {"enabled": False}
    assert client.get(f"{API}/oidc/start", follow_redirects=False).status_code == 404
    assert client.get(f"{API}/oidc/callback", follow_redirects=False).status_code == 404


def test_a_company_account_signs_in(client: TestClient, db: Session, sso: dict[str, Any]) -> None:
    u = make_user(db, username=UPN, role="it_support", auth_source="ad")
    assert client.get(f"{API}/sso").json() == {"enabled": True}
    q = _start(client)
    assert (q["response_type"], q["code_challenge_method"], q["client_id"]) == ("code", "S256", CLIENT)
    assert "openid" in q["scope"].split()
    sso["claims"] = _claims(q)
    r = _back(client, q)
    assert (r.status_code, r.headers["location"]) == (302, "/"), r.text
    code, verifier = sso["calls"][0]
    assert code == "the-code"  # PKCE: the verifier we kept hashes to the challenge we sent
    assert (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        == q["code_challenge"]
    )
    me = client.get(f"{API}/me")
    assert (me.status_code, me.json()["user"]["username"]) == (200, UPN), me.text
    log = db.scalars(select(AuditLog).where(AuditLog.action == "login")).one()
    assert log.diff == {"method": "oidc"}
    db.refresh(u)
    assert (u.oidc_oid, u.oidc_tid) == (OID, TENANT)  # bound on the first sign-in


@pytest.mark.parametrize(
    "who, change",
    [
        ("nobody", {}),  # no user in this system: not created by itself, an admin adds them first
        ("local", {}),  # a password account is not signed in by Microsoft
        ("inactive", {}),
        ("ok", {"aud": "someone-else"}),
        ("ok", {"iss": "https://login.microsoftonline.com/other-tenant/v2.0"}),
        ("ok", {"exp": 1}),
        ("ok", {"nonce": "replayed"}),
        ("ok", {"tid": "00000000-0000-0000-0000-000000000000"}),
        ("ok", {"oid": None}),
        ("ok", {"upn": None}),
    ],
)
def test_refused(
    client: TestClient, db: Session, sso: dict[str, Any], who: str, change: dict[str, object]
) -> None:
    if who != "nobody":
        make_user(
            db,
            username=UPN,
            auth_source="local" if who == "local" else "ad",
            is_active=who != "inactive",
        )
    q = _start(client)
    sso["claims"] = _claims(q, **change)
    r = _back(client, q)
    assert (r.status_code, r.headers["location"]) == (302, "/?sso=denied"), (who, change)
    assert client.get(f"{API}/me").status_code == 401
    fail = db.scalars(select(AuditLog).where(AuditLog.action == "sso_failed")).one()
    assert fail.diff["reason"] in oidc.REASONS


def _denied(client: TestClient, sso: dict[str, Any], **change: object) -> None:
    q = _start(client)
    sso["claims"] = _claims(q, **change)
    assert _back(client, q).headers["location"] == "/?sso=denied", change
    assert client.get(f"{API}/me").status_code == 401


@pytest.mark.parametrize(
    "claims",
    [
        {"upn": "manee.s@attacker.example"},  # the part before @ is not who it is
        {"upn": "Manee.S", "preferred_username": UPN, "email": UPN},  # only upn counts, and in full
        {"upn": "other@corp.example", "email": UPN},
    ],
)
def test_no_match_on_email_or_name_part(
    client: TestClient, db: Session, sso: dict[str, Any], claims: dict[str, object]
) -> None:
    make_user(db, username="manee.s", auth_source="ad")
    make_user(db, username="x", email=UPN, auth_source="ad")
    _denied(client, sso, **claims)


def test_an_email_equal_to_the_upn_never_binds(client: TestClient, db: Session, sso: dict[str, Any]) -> None:
    u = make_user(db, username="manee", email="Manee.S@corp.example", auth_source="ad")
    q = _start(client)
    sso["claims"] = _claims(q)
    assert _back(client, q).headers["location"] == "/?sso=denied"
    db.refresh(u)
    assert u.oidc_oid is None
    fail = db.scalars(select(AuditLog).where(AuditLog.action == "sso_failed")).one()
    assert fail.diff["reason"] == "no_user"


def test_binds_by_username_then_only_by_oid(client: TestClient, db: Session, sso: dict[str, Any]) -> None:
    u = make_user(db, username=UPN, auth_source="ad")
    make_user(
        db, username="manee2", email=UPN, auth_source="ad"
    )  # an email that matches is not a second match
    q = _start(client)
    sso["claims"] = _claims(q)
    assert _back(client, q).headers["location"] == "/"
    db.refresh(u)
    assert u.oidc_oid == OID
    client.cookies.clear()
    _denied(client, sso, oid="00000000-1111-2222-3333-444444444444")  # same UPN, another Entra object
    q = _start(client)
    sso["claims"] = _claims(q, upn="renamed@corp.example")  # bound: the oid is who it is
    assert _back(client, q).headers["location"] == "/"


def test_sso_failures_have_their_own_throttle(db: Session) -> None:
    from datetime import UTC, datetime

    from app.api.auth import SSO_BUCKET, throttle
    from app.errors import ApiError

    for _ in range(20):
        db.add(AuditLog(action="sso_failed", table_name="users", ip="10.0.0.6"))
    db.commit()
    now = datetime.now(UTC)
    throttle(db, "10.0.0.6", now)  # password logins are not blocked by SSO failures
    with pytest.raises(ApiError) as e:
        throttle(db, "10.0.0.6", now, SSO_BUCKET)
    assert e.value.status == 429


def test_reason_is_a_fixed_code(client: TestClient, db: Session, sso: dict[str, Any]) -> None:
    q = _start(client)
    _back(client, q, error="<script>evil</script>")
    fail = db.scalars(select(AuditLog).where(AuditLog.action == "sso_failed")).one()
    assert fail.diff["reason"] == "idp_error"


def test_state_must_match(client: TestClient, db: Session, sso: dict[str, Any]) -> None:
    make_user(db, username=UPN, auth_source="ad")
    q = _start(client)
    sso["claims"] = _claims(q)
    assert _back(client, {**q, "state": "forged"}).headers["location"] == "/?sso=denied"
    assert sso["calls"] == []  # never even asked for a token
    client.cookies.clear()
    assert _back(client, q).headers["location"] == "/?sso=denied"  # no cookie from our own start


def test_an_empty_state_never_matches(client: TestClient, db: Session, sso: dict[str, Any]) -> None:
    make_user(db, username=UPN, auth_source="ad")
    q = _start(client)
    sso["claims"] = _claims(q)
    client.cookies.set("itops_oidc", f".{q['nonce']}.v", path="/api/v1/auth/oidc")  # no state
    assert _back(client, {**q, "state": ""}).headers["location"] == "/?sso=denied"
    assert sso["calls"] == []


def test_a_company_account_has_no_password_login(client: TestClient, db: Session) -> None:
    make_user(db, username="manee.s", auth_source="ad")
    r = client.post(f"{API}/login", json={"username": "manee.s", "password": PASSWORD})
    assert r.status_code == 401


def test_the_last_local_admin_stays_local(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "admin", "boss")
    other = make_user(db, username="manee.s", role="it_support")
    r = client.patch(f"/api/v1/users/{other.id}", headers=h, json={"auth_source": "ad"})
    assert (r.status_code, r.json()["auth_source"]) == (200, "ad"), r.text
    boss = db.scalars(select(User.id).where(User.username == "boss")).one()
    r = client.patch(f"/api/v1/users/{boss}", headers=h, json={"auth_source": "ad"})
    assert (r.status_code, r.json()["error"]["code"]) == (409, "BREAK_GLASS"), r.text


@pytest.mark.parametrize("change", [{"is_active": False}, {"role": "it_system"}])
def test_the_last_local_admin_cannot_be_disabled_or_demoted(
    client: TestClient, db: Session, change: dict[str, object]
) -> None:
    h = signed_in(client, db, "admin", "boss")
    boss = db.scalars(select(User).where(User.username == "boss")).one()
    boss.auth_source = "ad"  # the actor is a company-account admin; still signed in
    db.commit()
    keeper = make_user(db, username="keeper", role="admin")
    r = client.patch(f"/api/v1/users/{keeper.id}", headers=h, json=change)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "BREAK_GLASS"), r.text
