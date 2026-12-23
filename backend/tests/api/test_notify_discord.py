"""SPEC §22 discord-notify: the same alerts as email and Teams, posted to a Discord channel by webhook."""

import json
from datetime import timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import AuditLog, NotifyOutbox
from app.services import alerting, notify
from tests.api.test_notify import API, NOW, outbox, settings, switch
from tests.api.test_notify_teams import URL as TEAMS_URL
from tests.api.test_notify_teams import put
from tests.api.test_users_admin import admin

URL = "https://discord.com/api/webhooks/1234567890/SECRETTOKEN_abcXYZ"


def discord_on(db: Session) -> None:
    notify.set_discord_url(db, URL)
    settings(db, discord_enabled=True)


def fake_discord(monkeypatch: pytest.MonkeyPatch, answers: list[httpx.Response]) -> list[httpx.Request]:
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return answers.pop(0) if answers else httpx.Response(200, json={"id": "1"})

    monkeypatch.setattr(notify, "DISCORD_TRANSPORT", httpx.MockTransport(handler))
    return seen


def test_admin_sets_the_webhook_and_never_sees_it_again(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = put(client, h, discord_enabled=True, discord_url=URL)
    assert r.status_code == 200, r.text
    s = r.json()["settings"]
    assert s["discord_enabled"] is True and s["discord_url_hint"] == URL[-4:]
    assert URL not in r.text and URL not in client.get(API, headers=h).text
    raw = db.execute(text("SELECT discord_url_enc::text FROM notify_settings")).scalar() or ""
    assert "SECRETTOKEN" not in raw and "discord.com" not in raw
    assert not any("SECRETTOKEN" in str(a.diff) for a in db.scalars(select(AuditLog)))
    # left out: kept; empty: removed (and Discord goes off)
    assert put(client, h, enabled=False).json()["settings"]["discord_url_hint"] == URL[-4:]
    cleared = put(client, h, discord_url="", discord_enabled=False).json()["settings"]
    assert (cleared["discord_url_hint"], cleared["discord_enabled"]) == (None, False)


@pytest.mark.parametrize(
    "good",
    [
        "https://discordapp.com/api/webhooks/1/abc",
        "https://ptb.discord.com/api/webhooks/1/abc",
        "https://canary.discord.com/api/webhooks/1/abc?thread_id=9",
    ],
)
def test_every_discord_webhook_address(client: TestClient, db: Session, good: str) -> None:
    h = admin(client, db)
    assert put(client, h, discord_enabled=True, discord_url=good).status_code == 200


@pytest.mark.parametrize(
    "bad",
    [
        "http://discord.com/api/webhooks/1/abc",  # not https
        "https://discord.com/channels/1/2",  # not a webhook
        "https://evil.discord.com/api/webhooks/1/abc",  # not Discord's own host
        "https://discord.com.evil.example/api/webhooks/1/abc",
        "https://user:pw@discord.com/api/webhooks/1/abc",
        "https://discord.com:8443/api/webhooks/1/abc",
        "not a url",
    ],
)
def test_only_discord_webhook_addresses(client: TestClient, db: Session, bad: str) -> None:
    h = admin(client, db)
    r = put(client, h, discord_enabled=True, discord_url=bad)
    assert r.status_code == 422 and r.json()["error"]["code"] == "BAD_DISCORD_URL"


def test_on_without_an_address_is_refused(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = put(client, h, discord_enabled=True)
    assert r.status_code == 422 and r.json()["error"]["code"] == "NO_DISCORD_URL"


def test_an_alert_goes_to_all_three_and_says_what_and_where(db: Session) -> None:
    sw = switch(db)
    notify.set_teams_url(db, TEAMS_URL)
    settings(db, teams_enabled=True)
    discord_on(db)
    alerting.sync(db, sw.id, "down", "ping ไม่ตอบ 3 ครั้ง", NOW)
    db.commit()
    rows = {m.channel: m for m in outbox(db)}
    assert set(rows) == {"email", "teams", "discord"}
    msg = json.loads(rows["discord"].body)
    assert msg["allowed_mentions"] == {"parse": []} and msg["username"] == "Stand-ALone IT Ops"
    [e] = msg["embeds"]
    assert e["title"] == "[Stand-ALone IT Ops] ล่ม: Cisco Switch #1"
    assert e["color"] == notify.DISCORD_COLOR["down"]
    fields = {f["name"]: f["value"] for f in e["fields"]}
    assert fields["สาเหตุ"] == "ping ไม่ตอบ 3 ครั้ง" and "ชั้น 1" in fields["ตำแหน่ง"]
    assert e["timestamp"].startswith(NOW.strftime("%Y-%m-%dT%H:%M"))
    assert URL not in rows["discord"].body


def test_colours_follow_what_happened(db: Session) -> None:
    sw = switch(db)
    settings(db, enabled=False, min_severity="warn")
    discord_on(db)
    alerting.sync(db, sw.id, "warn", "ช้า", NOW)
    alerting.sync(db, sw.id, "ok", "", NOW + timedelta(minutes=1))
    db.commit()
    colours = [json.loads(m.body)["embeds"][0]["color"] for m in outbox(db)]
    assert colours == [notify.DISCORD_COLOR["warn"], notify.DISCORD_COLOR["resolved"]]


def test_discord_only_and_the_same_rules(db: Session) -> None:
    sw = switch(db)
    discord_on(db)
    settings(db, enabled=False)  # email off, Discord on
    alerting.sync(db, sw.id, "warn", "ช้า", NOW)  # below "down only"
    db.commit()
    assert outbox(db) == []
    alerting.sync(db, sw.id, "down", "ล่ม", NOW + timedelta(minutes=1))
    db.commit()
    assert [m.channel for m in outbox(db)] == ["discord"]
    settings(db, discord_enabled=False)
    alerting.sync(db, sw.id, "ok", "", NOW + timedelta(minutes=2))
    db.commit()
    assert [m.channel for m in outbox(db)] == ["discord"]  # nothing new: all off


def test_a_name_with_everyone_pings_nobody_and_long_text_fits(db: Session) -> None:
    sw = switch(db)
    sw.name = "@everyone @here " + "ก" * 100
    discord_on(db)
    alerting.sync(db, sw.id, "down", "x" * 3000, NOW)
    db.commit()
    [m] = [m for m in outbox(db) if m.channel == "discord"]
    msg = json.loads(m.body)
    assert msg["allowed_mentions"] == {"parse": []} and "content" not in msg
    e = msg["embeds"][0]
    assert len(e["title"]) <= 256 and all(
        len(f["value"]) <= 1024 and len(f["name"]) <= 256 for f in e["fields"]
    )
    assert len(e["title"]) + sum(len(f["name"]) + len(f["value"]) for f in e["fields"]) <= 6000


def test_delivery_posts_with_wait_and_retries_a_server_error(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw = switch(db)
    discord_on(db)
    settings(db, enabled=False)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    seen = fake_discord(monkeypatch, [httpx.Response(502)])
    notify.deliver(db, NOW + timedelta(seconds=5), configured=False)  # no SMTP: Discord still goes
    [m] = outbox(db)
    assert (
        m.status == "pending"
        and m.attempts == 1
        and "502" in m.last_error
        and "SECRETTOKEN" not in m.last_error
    )
    notify.deliver(db, (m.next_try_at or NOW) + timedelta(seconds=1), configured=False)
    db.refresh(m)
    assert m.status == "sent" and len(seen) == 2
    assert seen[0].url.copy_remove_param("wait") == httpx.URL(URL) and seen[0].url.params["wait"] == "true"
    assert seen[0].headers["content-type"] == "application/json"
    assert json.loads(seen[0].content)["embeds"][0]["title"].startswith("[Stand-ALone IT Ops]")


def test_rate_limited_waits_as_long_as_discord_says(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    sw = switch(db)
    discord_on(db)
    settings(db, enabled=False)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    seen = fake_discord(monkeypatch, [httpx.Response(429, json={"retry_after": 42.5, "global": False})])
    at = NOW + timedelta(seconds=5)
    notify.deliver(db, at, configured=False)
    [m] = outbox(db)
    assert m.status == "pending" and m.next_try_at is not None and m.next_try_at >= at + timedelta(seconds=42)
    assert "429" in m.last_error
    notify.deliver(db, at + timedelta(seconds=30), configured=False)  # too early: not asked again
    assert len(seen) == 1
    notify.deliver(db, at + timedelta(seconds=44), configured=False)
    db.refresh(m)
    assert m.status == "sent" and len(seen) == 2


@pytest.mark.parametrize("code", [401, 403, 404])
def test_a_deleted_webhook_is_not_tried_again(
    db: Session, monkeypatch: pytest.MonkeyPatch, code: int
) -> None:
    sw = switch(db)
    discord_on(db)
    settings(db, enabled=False)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    seen = fake_discord(
        monkeypatch, [httpx.Response(code, json={"message": "Unknown Webhook", "code": 10015})]
    )
    notify.deliver(db, NOW + timedelta(seconds=5), configured=False)
    [m] = outbox(db)
    assert m.status == "failed" and "webhook ใช้ไม่ได้" in m.last_error
    notify.deliver(db, NOW + timedelta(hours=2), configured=False)
    assert len(seen) == 1


def test_a_discord_problem_never_holds_up_email_or_teams(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw = switch(db)
    notify.set_teams_url(db, TEAMS_URL)
    settings(db, teams_enabled=True)
    discord_on(db)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()

    def refused(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=req)

    monkeypatch.setattr(notify, "DISCORD_TRANSPORT", httpx.MockTransport(refused))
    monkeypatch.setattr(notify, "TEAMS_TRANSPORT", httpx.MockTransport(lambda r: httpx.Response(202)))
    sent: list[NotifyOutbox] = []
    notify.deliver(db, NOW + timedelta(seconds=5), send=sent.append, configured=True)
    rows = {m.channel: m for m in outbox(db)}
    assert rows["email"].status == "sent" and rows["teams"].status == "sent" and len(sent) == 1
    assert rows["discord"].status == "pending" and rows["discord"].attempts == 1


def test_a_test_message(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = client.post(f"{API}/test", headers=h, json={"channel": "discord"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "NO_DISCORD_URL"  # no address yet
    put(client, h, discord_enabled=True, discord_url=URL)
    r = client.post(f"{API}/test", headers=h, json={"channel": "discord"})
    assert r.status_code == 202, r.text
    assert r.json()["channel"] == "discord"
    body = json.loads(db.scalars(select(NotifyOutbox.body).where(NotifyOutbox.channel == "discord")).one())
    assert "ทดสอบ" in body["embeds"][0]["title"] and body["allowed_mentions"] == {"parse": []}
    assert [m["channel"] for m in client.get(f"{API}/log", headers=h).json()] == ["discord"]


def test_any_message_fits_discords_limits() -> None:
    msg = json.loads(notify._discord("ห" * 300, [("ข" * 300, "ค" * 5000)] * 7, None, "down", NOW))
    e = msg["embeds"][0]
    assert len(e["title"]) == 256 and all(
        len(f["name"]) <= 256 and len(f["value"]) <= 1024 for f in e["fields"]
    )
    assert len(e["title"]) + sum(len(f["name"]) + len(f["value"]) for f in e["fields"]) <= 6000
