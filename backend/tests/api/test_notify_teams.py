"""SPEC §20 teams-notify: the same alerts as email, posted to a Teams channel through a Workflows webhook."""

import json
from datetime import timedelta
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import AuditLog, NotifyOutbox
from app.services import alerting, notify
from tests.api.test_notify import API, NOW, outbox, settings, switch
from tests.api.test_users_admin import admin

URL = "https://prod-12.southeastasia.logic.azure.com:443/workflows/abc123/triggers/manual/paths/invoke?sig=SECRETSIG987"


def put(client: TestClient, h: dict[str, str], **over: Any) -> Any:
    cur = client.get(API, headers=h).json()["settings"]
    body = {k: cur[k] for k in ("version", "enabled", "sender", "recipients", "min_severity", "on_resolve")}
    return client.put(API, headers=h, json={**body, **over})


def teams_on(db: Session) -> None:
    notify.set_teams_url(db, URL)
    settings(db, teams_enabled=True)


def test_admin_sets_the_webhook_and_never_sees_it_again(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = put(client, h, teams_enabled=True, teams_url=URL)
    assert r.status_code == 200, r.text
    s = r.json()["settings"]
    assert s["teams_enabled"] is True and s["teams_url_hint"] == URL[-4:]
    assert URL not in r.text and URL not in client.get(API, headers=h).text
    raw = db.execute(text("SELECT teams_url_enc::text FROM notify_settings")).scalar() or ""
    assert "SECRETSIG987" not in raw and "logic.azure.com" not in raw
    assert not any("SECRETSIG987" in str(a.diff) for a in db.scalars(select(AuditLog)))
    # left out: kept; empty: removed (and Teams goes off)
    assert put(client, h, enabled=False).json()["settings"]["teams_url_hint"] == URL[-4:]
    cleared = put(client, h, teams_url="", teams_enabled=False).json()["settings"]
    assert (cleared["teams_url_hint"], cleared["teams_enabled"]) == (None, False)


@pytest.mark.parametrize(
    "bad",
    [
        "http://prod-12.southeastasia.logic.azure.com/workflows/x",  # not https
        "https://evil.example.com/hook",  # not Microsoft
        "https://logic.azure.com.evil.example/hook",
        "https://user:pw@prod.logic.azure.com/x",
        "not a url",
    ],
)
def test_only_microsoft_workflow_addresses(client: TestClient, db: Session, bad: str) -> None:
    h = admin(client, db)
    r = put(client, h, teams_enabled=True, teams_url=bad)
    assert r.status_code == 422 and r.json()["error"]["code"] == "BAD_TEAMS_URL"


def test_on_without_an_address_is_refused(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    assert put(client, h, teams_enabled=True).status_code == 422


def test_an_alert_goes_to_email_and_to_teams(db: Session) -> None:
    sw = switch(db)
    teams_on(db)
    alerting.sync(db, sw.id, "down", "ping ไม่ตอบ 3 ครั้ง", NOW)
    db.commit()
    rows = {m.channel: m for m in outbox(db)}
    assert set(rows) == {"email", "teams"}
    card = json.loads(rows["teams"].body)
    content = card["attachments"][0]["content"]
    assert card["type"] == "message" and content["type"] == "AdaptiveCard"
    assert content["body"][0]["text"] == "[Stand-ALone IT Ops] ล่ม: Cisco Switch #1"
    facts = {f["title"]: f["value"] for f in content["body"][1]["facts"]}
    assert facts["สาเหตุ"] == "ping ไม่ตอบ 3 ครั้ง" and "ชั้น 1" in facts["ตำแหน่ง"]
    assert URL not in rows["teams"].body


def test_teams_only_and_the_same_rules(db: Session) -> None:
    sw = switch(db)
    teams_on(db)
    settings(db, enabled=False)  # email off, Teams on
    alerting.sync(db, sw.id, "warn", "ช้า", NOW)  # below "down only"
    db.commit()
    assert outbox(db) == []
    alerting.sync(db, sw.id, "down", "ล่ม", NOW + timedelta(minutes=1))
    db.commit()
    assert [m.channel for m in outbox(db)] == ["teams"]
    settings(db, teams_enabled=False)
    alerting.sync(db, sw.id, "ok", "", NOW + timedelta(minutes=2))
    db.commit()
    assert [m.channel for m in outbox(db)] == ["teams"]  # nothing new: both off


def fake_teams(monkeypatch: pytest.MonkeyPatch, answers: list[int]) -> list[httpx.Request]:
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(answers.pop(0) if answers else 202)

    monkeypatch.setattr(notify, "TEAMS_TRANSPORT", httpx.MockTransport(handler))
    return seen


def test_delivery_posts_the_card_and_retries_a_failure(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    sw = switch(db)
    teams_on(db)
    settings(db, enabled=False)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    seen = fake_teams(monkeypatch, [500, 202])
    notify.deliver(db, NOW + timedelta(seconds=5), configured=False)  # no SMTP: Teams still goes
    [m] = outbox(db)
    assert m.status == "pending" and m.attempts == 1 and "500" in m.last_error and URL not in m.last_error
    notify.deliver(db, (m.next_try_at or NOW) + timedelta(seconds=1), configured=False)
    db.refresh(m)
    assert m.status == "sent" and len(seen) == 2
    assert seen[0].url == httpx.URL(URL) and seen[0].headers["content-type"] == "application/json"
    assert (
        json.loads(seen[0].content)["attachments"][0]["contentType"]
        == "application/vnd.microsoft.card.adaptive"
    )


def test_a_teams_problem_never_holds_up_email(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    sw = switch(db)
    teams_on(db)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()

    def refused(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=req)

    monkeypatch.setattr(notify, "TEAMS_TRANSPORT", httpx.MockTransport(refused))
    sent: list[NotifyOutbox] = []
    notify.deliver(db, NOW + timedelta(seconds=5), send=sent.append, configured=True)
    rows = {m.channel: m for m in outbox(db)}
    assert rows["email"].status == "sent" and len(sent) == 1
    assert rows["teams"].status == "pending" and rows["teams"].attempts == 1


def test_a_test_card(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    assert (
        client.post(f"{API}/test", headers=h, json={"channel": "teams"}).status_code == 422
    )  # no address yet
    put(client, h, teams_enabled=True, teams_url=URL)
    r = client.post(f"{API}/test", headers=h, json={"channel": "teams"})
    assert r.status_code == 202, r.text
    assert r.json()["channel"] == "teams"
    body = json.loads(db.scalars(select(NotifyOutbox.body).where(NotifyOutbox.channel == "teams")).one())
    assert "ทดสอบ" in body["attachments"][0]["content"]["body"][0]["text"]
    assert [m["channel"] for m in client.get(f"{API}/log", headers=h).json()] == ["teams"]
    # an email test still works as before (no body)
    assert client.post(f"{API}/test", headers=h).json()["channel"] == "email"
