"""Alerts by email (SPEC §2 notifications, Phase 8). Admin chooses the sender, the recipients, which alerts
(down only, or down and warnings) and whether a recovery is mailed too. Mail goes through an outbox: queued in
the same transaction as the alert, sent by the monitoring process, retried, and expired after an hour so a
late mail server never floods people with old alerts. The SMTP account and password live in backend/.env.
"""

import smtplib
import uuid
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Alert, Asset, AuditLog, NotifyOutbox, NotifySettings
from app.services import alerting, notify
from tests.api.test_checks import signed_in
from tests.api.test_users_admin import admin
from tests.seeds.floor1 import seed_floor1, seed_floor1_assets

API = "/api/v1/admin/notify"
NOW = datetime(2026, 11, 13, 3, 0, tzinfo=UTC)  # 10:00 in Bangkok


def switch(db: Session) -> Asset:
    seed_floor1(db)
    seed_floor1_assets(db)
    return db.scalars(select(Asset).where(Asset.name == "Cisco Switch #1")).one()


def outbox(db: Session) -> list[NotifyOutbox]:
    return list(db.scalars(select(NotifyOutbox).order_by(NotifyOutbox.created_at)))


def settings(db: Session, **kw: Any) -> NotifySettings:
    s = notify.current(db)
    for k, v in kw.items():
        setattr(s, k, v)
    db.commit()
    return s


# ---- settings ----------------------------------------------------------------------------------------


def test_defaults_send_down_alerts_from_and_to_the_it_mailbox(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = client.get(API, headers=h)
    assert r.status_code == 200, r.text
    s = r.json()["settings"]
    assert s["sender"] == "it@example.com"
    assert s["recipients"] == ["it@example.com"]
    assert s["min_severity"] == "down" and s["on_resolve"] is True and s["enabled"] is True
    assert r.json()["smtp"]["configured"] is False  # no SMTP in the test environment


def test_admin_changes_the_sender_and_recipients_checked_and_audited(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    s = client.get(API, headers=h).json()["settings"]
    body = {
        "version": s["version"],
        "enabled": True,
        "sender": " IT-Alerts@Example.com ",
        "recipients": ["a@example.com", "B@example.com", "a@example.com"],
        "min_severity": "warn",
        "on_resolve": False,
    }
    r = client.put(API, headers=h, json=body)
    assert r.status_code == 200, r.text
    out = r.json()["settings"]
    assert out["sender"] == "it-alerts@example.com"
    assert out["recipients"] == ["a@example.com", "b@example.com"]  # trimmed, lower case, once each
    log = db.scalars(select(AuditLog).where(AuditLog.action == "notify_settings")).one()
    assert log.diff and log.diff["after"]["sender"] == "it-alerts@example.com"
    stale = client.put(API, headers=h, json=body)  # the old version again
    assert stale.status_code == 409
    for bad in (
        {"sender": "not an email"},
        {"recipients": ["x@y\nBcc: evil@z.com"]},
        {"recipients": [f"u{i}@example.com" for i in range(21)]},
        {"min_severity": "info"},
    ):
        r = client.put(API, headers=h, json={**body, "version": out["version"], **bad})
        assert r.status_code == 422, bad


def test_only_admin(client: TestClient, db: Session) -> None:
    h = signed_in(client, db, "it_system")
    assert client.get(API, headers=h).status_code == 403
    assert client.post(f"{API}/test", headers=h).status_code == 403


# ---- what gets queued --------------------------------------------------------------------------------


def test_a_device_going_down_queues_one_mail_that_says_what_and_where(db: Session) -> None:
    sw = switch(db)
    alerting.sync(db, sw.id, "down", "ping ไม่ตอบ 3 ครั้ง", NOW)
    db.commit()
    [m] = outbox(db)
    assert m.event == "opened" and m.status == "pending"
    assert m.sender == "it@example.com" and m.recipients == ["it@example.com"]
    assert m.subject == "[Stand-ALone IT Ops] ล่ม: Cisco Switch #1"
    assert "ping ไม่ตอบ 3 ครั้ง" in m.body
    assert "ชั้น 1" in m.body and "ห้องระบบไฟ" in m.body  # where to walk to
    assert "13/11/2569 10:00" in m.body  # Thai date, Bangkok time
    alerting.sync(db, sw.id, "down", "ยังไม่ตอบ", NOW + timedelta(minutes=1))
    db.commit()
    assert len(outbox(db)) == 1  # still the same alert: no second mail


def test_warnings_only_when_asked_and_nothing_when_switched_off(db: Session) -> None:
    sw = switch(db)
    alerting.sync(db, sw.id, "warn", "ตอบช้า 900 ms", NOW)
    db.commit()
    assert outbox(db) == []  # default: down only
    settings(db, min_severity="warn")
    alerting.sync(db, sw.id, "ok", "", NOW + timedelta(minutes=1))
    alerting.sync(db, sw.id, "warn", "ตอบช้า 900 ms", NOW + timedelta(minutes=2))
    db.commit()
    assert [m.subject for m in outbox(db)][-1] == "[Stand-ALone IT Ops] เตือน: Cisco Switch #1"
    settings(db, enabled=False)
    before = len(outbox(db))
    alerting.sync(db, sw.id, "down", "ล่ม", NOW + timedelta(minutes=3))
    db.commit()
    assert len(outbox(db)) == before


def test_recovery_is_mailed_whether_it_closes_by_itself_or_by_hand(client: TestClient, db: Session) -> None:
    sw = switch(db)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    alerting.sync(db, sw.id, "ok", "", NOW + timedelta(minutes=5))
    db.commit()
    assert [m.event for m in outbox(db)] == ["opened", "resolved"]
    assert outbox(db)[1].subject == "[Stand-ALone IT Ops] กลับมาปกติ: Cisco Switch #1"
    alerting.sync(db, sw.id, "down", "ล่มอีก", NOW + timedelta(minutes=6))
    db.commit()
    a = db.scalars(select(Alert).where(Alert.state != "resolved")).one()
    h = signed_in(client, db, "it_operator", "op1")
    assert client.post(f"/api/v1/alerts/{a.id}/resolve", headers=h, json={}).status_code == 200
    db.expire_all()
    assert [m.event for m in outbox(db)][-1] == "resolved"
    settings(db, on_resolve=False)
    resolved = sum(m.event == "resolved" for m in outbox(db))
    alerting.sync(db, sw.id, "down", "อีกแล้ว", NOW + timedelta(minutes=7))
    alerting.sync(db, sw.id, "ok", "", NOW + timedelta(minutes=8))
    db.commit()
    assert sum(m.event == "resolved" for m in outbox(db)) == resolved  # recovery not mailed when switched off
    assert sum(m.event == "opened" for m in outbox(db)) == 3


# ---- delivery -----------------------------------------------------------------------------------------


class Box:
    def __init__(self, fail: int = 0) -> None:
        self.sent: list[NotifyOutbox] = []
        self.fail = fail

    def __call__(self, m: NotifyOutbox) -> None:
        if self.fail:
            self.fail -= 1
            raise smtplib.SMTPServerDisconnected("server went away")
        self.sent.append(m)


def test_pending_mail_is_sent_once(db: Session) -> None:
    sw = switch(db)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    box = Box()
    assert notify.deliver(db, NOW + timedelta(seconds=5), send=box, configured=True) == {
        "sent": 1,
        "failed": 0,
    }
    assert notify.deliver(db, NOW + timedelta(seconds=10), send=box, configured=True)["sent"] == 0
    [m] = outbox(db)
    assert m.status == "sent" and m.sent_at is not None and len(box.sent) == 1


def test_a_failing_server_is_retried_then_given_up(db: Session) -> None:
    sw = switch(db)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    box = Box(fail=1)
    notify.deliver(db, NOW, send=box, configured=True)
    [m] = outbox(db)
    assert m.status == "pending" and m.attempts == 1 and "went away" in m.last_error
    assert m.next_try_at and m.next_try_at > NOW
    notify.deliver(db, NOW + timedelta(seconds=30), send=box, configured=True)  # too early
    assert box.sent == []
    notify.deliver(db, m.next_try_at + timedelta(seconds=1), send=box, configured=True)
    assert outbox(db)[0].status == "sent"
    alerting.sync(db, sw.id, "ok", "", NOW + timedelta(minutes=1))
    db.commit()
    never = Box(fail=99)
    t = NOW + timedelta(minutes=2)
    for _ in range(notify.MAX_ATTEMPTS):
        t += timedelta(minutes=40)
        notify.deliver(db, t, send=never, configured=True)
    last = outbox(db)[-1]
    assert last.status in ("failed", "expired")


def test_old_mail_is_never_sent_late_and_no_smtp_means_wait(db: Session) -> None:
    sw = switch(db)
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    box = Box()
    notify.deliver(db, NOW + timedelta(minutes=1), send=box, configured=False)
    [m] = outbox(db)
    assert m.status == "pending" and "SMTP" in m.last_error and box.sent == []
    notify.deliver(db, NOW + timedelta(hours=2), send=box, configured=True)
    assert outbox(db)[0].status == "expired" and box.sent == []


def test_the_message_on_the_wire(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}

    class FakeSMTP:
        def __init__(self, host: str, port: int, timeout: float) -> None:
            seen["at"] = (host, port)

        def __enter__(self) -> "FakeSMTP":
            return self

        def __exit__(self, *a: object) -> None:
            pass

        def starttls(self, context: object) -> None:
            seen["tls"] = True

        def login(self, user: str, password: str) -> None:
            seen["login"] = user

        def send_message(self, msg: EmailMessage) -> None:
            seen["msg"] = msg

    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    m = NotifyOutbox(
        id=uuid.uuid4(),
        event="test",
        sender="it@example.com",
        recipients=["a@x.th", "b@x.th"],
        subject="[Stand-ALone IT Ops] ทดสอบ",
        body="สวัสดี",
    )
    notify.smtp_send(
        m, host="smtp.office365.com", port=587, user="it@example.com", password="pw", starttls=True
    )
    assert seen["at"] == ("smtp.office365.com", 587) and seen["tls"] and seen["login"] == "it@example.com"
    msg = seen["msg"]
    assert msg["From"] == "it@example.com" and msg["To"] == "a@x.th, b@x.th"
    assert msg["Subject"] == "[Stand-ALone IT Ops] ทดสอบ" and "สวัสดี" in msg.get_content()


def test_no_password_over_a_plain_connection_and_465_is_implicit_tls(monkeypatch: pytest.MonkeyPatch) -> None:
    """SPEC §30.2: STARTTLS off on 587 → refuse before login; 465 → SMTP_SSL with the CA_BUNDLE context."""
    seen: list[str] = []

    class Fake:
        def __init__(self, host: str, port: int, timeout: float, context: object = None) -> None:
            seen.append(f"{type(self).__name__}:{port}:{context is not None}")

        def __enter__(self) -> "Fake":
            return self

        def __exit__(self, *a: object) -> None:
            pass

        def login(self, user: str, password: str) -> None:
            seen.append("login")

        def send_message(self, msg: EmailMessage) -> None:
            seen.append("sent")

    class SMTP(Fake): ...

    class SMTP_SSL(Fake): ...  # noqa: N801

    monkeypatch.setattr(smtplib, "SMTP", SMTP)
    monkeypatch.setattr(smtplib, "SMTP_SSL", SMTP_SSL)
    m = NotifyOutbox(
        id=uuid.uuid4(), event="test", sender="it@x.th", recipients=["a@x.th"], subject="s", body="b"
    )
    with pytest.raises(smtplib.SMTPException, match="ไม่เข้ารหัส"):
        notify.smtp_send(m, host="h", port=587, user="it@x.th", password="pw", starttls=False)
    assert "login" not in seen
    seen.clear()
    notify.smtp_send(m, host="h", port=465, user="it@x.th", password="pw", starttls=True)
    assert seen == ["SMTP_SSL:465:True", "login", "sent"]


def test_admin_sends_a_test_mail_and_sees_the_log(client: TestClient, db: Session) -> None:
    h = admin(client, db)
    r = client.post(f"{API}/test", headers=h)
    assert r.status_code == 202, r.text
    assert r.json()["event"] == "test" and r.json()["status"] == "pending"
    log = client.get(f"{API}/log", headers=h).json()
    assert log[0]["subject"].startswith("[Stand-ALone IT Ops] ทดสอบ") and log[0]["status"] == "pending"
    assert "body" not in log[0]


# ---- review fixes (Phase 8) -----------------------------------------------------------------------------


def _pending(db: Session, n: int) -> list[NotifyOutbox]:
    ms = [
        NotifyOutbox(
            id=uuid.uuid4(),
            event="test",
            sender="it@example.com",
            recipients=["it@example.com"],
            subject=f"mail {i}",
            body="-",
            next_try_at=NOW,
            created_at=NOW + timedelta(seconds=i),
        )
        for i in range(n)
    ]
    db.add_all(ms)
    db.commit()
    return ms


class Unreachable:
    """A mail server that cannot be reached: each try would hang until the 20 s timeout."""

    def __init__(self, exc: Exception) -> None:
        self.exc, self.calls = exc, 0

    def __call__(self, m: NotifyOutbox) -> None:
        self.calls += 1
        raise self.exc


@pytest.mark.parametrize(
    "exc",
    [
        TimeoutError("timed out"),
        ConnectionRefusedError(61, "refused"),
        smtplib.SMTPAuthenticationError(535, b"no"),
    ],
)
def test_a_server_problem_stops_the_round_so_monitoring_is_not_held_up(db: Session, exc: Exception) -> None:
    _pending(db, 5)
    down = Unreachable(exc)
    notify.deliver(db, NOW + timedelta(seconds=10), send=down, configured=True)
    assert down.calls == 1  # not 5 × 20 s while ping checks wait
    ms = outbox(db)
    assert ms[0].attempts == 1 and ms[0].next_try_at > NOW + timedelta(seconds=10)
    assert all(m.status == "pending" and m.attempts == 0 for m in ms[1:])  # untouched: tried next round


def test_one_refused_address_does_not_stop_the_others(db: Session) -> None:
    _pending(db, 3)
    sent: list[str] = []

    def picky(m: NotifyOutbox) -> None:
        if m.subject == "mail 0":
            raise smtplib.SMTPRecipientsRefused({"x@y.z": (550, b"no such user")})
        sent.append(m.subject)

    notify.deliver(db, NOW + timedelta(seconds=10), send=picky, configured=True)
    assert sent == ["mail 1", "mail 2"]


def test_a_line_break_in_a_device_name_never_reaches_the_subject(db: Session) -> None:
    sw = switch(db)
    sw.name = "Cisco Switch\n#1\r\nBcc: x@evil.test"  # e.g. Alt+Enter in an imported Excel cell
    db.commit()
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    db.commit()
    [m] = outbox(db)
    assert "\n" not in m.subject and "\r" not in m.subject
    assert m.subject == "[Stand-ALone IT Ops] ล่ม: Cisco Switch #1 Bcc: x@evil.test"


# ---- per-site recipients (SPEC §49.4) -------------------------------------------------------------------


def test_a_sites_alerts_go_to_its_own_recipients_else_the_global_ones(
    client: TestClient, db: Session
) -> None:
    from app.models import Site

    h = admin(client, db)
    site = client.post("/api/v1/sites", headers=h, json={"code": "NT-B", "name": "ไซต์บี"}).json()
    r = client.put(f"{API}/sites/{site['id']}", headers=h, json={"recipients": [" B-IT@example.com "]})
    assert r.status_code == 200, r.text
    assert r.json() == {"site_id": site["id"], "recipients": ["b-it@example.com"]}
    assert {"site_id": site["id"], "name": "ไซต์บี", "recipients": ["b-it@example.com"]} in client.get(
        API, headers=h
    ).json()["sites"]
    bad = client.put(f"{API}/sites/{site['id']}", headers=h, json={"recipients": ["x@y\nBcc: z@q.com"]})
    assert bad.status_code == 422
    assert db.scalars(select(AuditLog).where(AuditLog.action == "notify_site_recipients")).one()

    sw = switch(db)  # head office: no recipients of its own
    sw_b = Asset(name="Router B", type_code="router", site_id=site["id"])
    db.add(sw_b)
    db.commit()
    alerting.sync(db, sw.id, "down", "ล่ม", NOW)
    alerting.sync(db, sw_b.id, "down", "ล่ม", NOW)
    db.commit()
    to = {m.subject: m.recipients for m in outbox(db)}
    assert to["[Stand-ALone IT Ops] ล่ม: Cisco Switch #1"] == ["it@example.com"]
    assert to["[Stand-ALone IT Ops] ล่ม: Router B"] == ["b-it@example.com"]
    notify.queue_message(db, "reminder", "MA ไซต์บี", [], None, NOW, site_id=db.get(Site, site["id"]).id)
    db.commit()
    assert {m.subject: m.recipients for m in outbox(db)}["MA ไซต์บี"] == ["b-it@example.com"]
    assert client.get(API, headers=signed_in(client, db, "it_system", "sys2")).status_code == 403
