"""Alerts by email (Phase 8), to a Microsoft Teams channel and to a Discord channel.

- What: Admin's settings (one row) — on/off, the From address, the recipients, down only or warnings too,
  and whether a recovery is mailed. The SMTP account and password stay in backend/.env.
- When: `queue()` is called where an alert opens or closes (app/services/alerting.py), so the mail is written
  in the same transaction as the alert — never lost, never sent for an alert that was rolled back.
- How: the monitoring process calls `deliver()` every tick. A failure is retried later (1, 2, 5, 10, 30 min),
  then given up; a mail not sent within an hour expires, so a mail server that comes back late never floods
  people with old alerts.
- Plain text only; every header value is a checked address or our own subject (no header injection).
- Teams: the same alerts and rules, an Adaptive Card posted to Admin's Workflows webhook. Its address is a
  secret (anyone holding it can post): stored encrypted, and only Microsoft workflow hosts are accepted.
  Same outbox and retries; a Teams problem never holds up email.
- Discord: the same again, one embed posted to Admin's channel webhook — encrypted the same way, only
  Discord's own webhook addresses. Nobody is ever pinged (`allowed_mentions` empty), a 429 waits as long as
  Discord says, and a webhook Discord no longer knows (401/403/404) is not tried again.
"""

import json
import math
import re
import smtplib
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app import crypto
from app.audit import audit
from app.config import get_settings, tls_context
from app.errors import ApiError
from app.models import Alert, Asset, NotifyOutbox, NotifySettings, Site, User

APP = get_settings().app_name  # mail subjects and chat cards say where they came from
TZ = ZoneInfo(get_settings().timezone)  # local time of the company (TIMEZONE in .env)
EMAIL = re.compile(
    r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9-]+)+$"
)
MAX_RECIPIENTS = 20
MAX_ATTEMPTS = 5
BACKOFF_MIN = (1, 2, 5, 10, 30)
EXPIRE = timedelta(hours=1)
RANK = {"warn": 1, "down": 2}
WORD = {"down": "ล่ม", "warn": "เตือน"}
# Wrong for this one mail only (an address refused, a bad header): try the next mail in the same round.
# Anything else (timeout, refused connection, bad login) is the server: stop the round, so a server that
# hangs costs the monitoring loop one timeout per tick, not one per pending mail.
THIS_MAIL = (smtplib.SMTPRecipientsRefused, smtplib.SMTPSenderRefused, smtplib.SMTPDataError, ValueError)
TEAMS_LABEL = "itops-teams-v1"
TEAMS_HOSTS = (".logic.azure.com", ".powerplatform.com")  # Teams Workflows (Power Automate) webhooks
TEAMS_TRANSPORT: httpx.BaseTransport | None = None  # tests answer for Teams
DISCORD_LABEL = "itops-discord-v1"
DISCORD_HOSTS = frozenset({"discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"})
DISCORD_TRANSPORT: httpx.BaseTransport | None = None  # tests answer for Discord
DISCORD_COLOR = {"down": 0xD93636, "warn": 0xE8A23A, "resolved": 0x2E9E5B, "test": 0x3B82F6}
DISCORD_GONE = "webhook ใช้ไม่ได้ (ถูกลบหรือที่อยู่ผิด) — สร้าง webhook ใหม่ใน Discord แล้ววางที่อยู่ใหม่"
FOOTER = f"— อีเมลอัตโนมัติจาก {get_settings().app_name} · ตั้งค่าผู้รับได้ที่แท็บแจ้งเตือน (Admin)"


# ---- settings ----------------------------------------------------------------------------------------


def current(db: Session) -> NotifySettings:
    s = db.get(NotifySettings, 1)
    if s is None:  # first use: send from and to ALERT_MAILBOX (.env) until Admin changes it
        box = get_settings().alert_mailbox
        s = NotifySettings(id=1, sender=box, recipients=[box] if box else [])
        db.add(s)
        db.flush()
    return s


def recipients_for(db: Session, s: NotifySettings, site_id: uuid.UUID | None) -> list[str]:
    """a site's own recipients, else the global ones."""
    site = db.get(Site, site_id) if site_id else None
    return list(site.notify_recipients) if site is not None and site.notify_recipients else list(s.recipients)


def site_recipients(db: Session) -> list[dict[str, Any]]:
    rows = db.scalars(select(Site).where(Site.status == "active").order_by(Site.name))
    return [{"site_id": x.id, "name": x.name, "recipients": list(x.notify_recipients)} for x in rows]


def set_site_recipients(db: Session, user: User, site_id: uuid.UUID, recipients: list[str]) -> Site:
    """Empty = the site's mail goes to the global recipients again."""
    site = db.get(Site, site_id)
    if site is None:
        raise ApiError(404, "NOT_FOUND", "ไม่พบไซต์")
    to = list(dict.fromkeys(clean_address(r) for r in recipients if r.strip()))
    if len(to) > MAX_RECIPIENTS:
        raise ApiError(422, "TOO_MANY", f"ผู้รับได้ไม่เกิน {MAX_RECIPIENTS} อีเมล (ใช้อีเมลกลุ่มแทนได้)")
    before, site.notify_recipients = list(site.notify_recipients), to
    audit(
        db,
        "notify_site_recipients",
        "sites",
        row_id=site.id,
        user_id=user.id,
        diff={"site": site.name, "before": before, "after": to},
    )
    db.commit()
    return site


def clean_address(v: str) -> str:
    a = v.strip().lower()
    if len(a) > 254 or not EMAIL.match(a):
        raise ApiError(422, "BAD_EMAIL", f"ที่อยู่อีเมลไม่ถูกต้อง: {v.strip()[:60]}")
    return a


def update(
    db: Session,
    user: User,
    *,
    version: int,
    enabled: bool,
    sender: str,
    recipients: list[str],
    min_severity: str,
    on_resolve: bool,
    teams_enabled: bool | None = None,
    teams_url: str | None = None,
    discord_enabled: bool | None = None,
    discord_url: str | None = None,
) -> NotifySettings:
    s = current(db)
    if version != s.version:
        raise ApiError(409, "VERSION_CONFLICT", "มีคนแก้การตั้งค่านี้ไปก่อน — โหลดใหม่แล้วลองอีกครั้ง")
    if min_severity not in RANK:
        raise ApiError(422, "BAD_SEVERITY", "เลือกได้: ล่มอย่างเดียว หรือ ล่มและเตือน")
    to = list(dict.fromkeys(clean_address(r) for r in recipients if r.strip()))
    if len(to) > MAX_RECIPIENTS:
        raise ApiError(422, "TOO_MANY", f"ผู้รับได้ไม่เกิน {MAX_RECIPIENTS} อีเมล (ใช้อีเมลกลุ่มแทนได้)")
    if enabled and not to:
        raise ApiError(422, "NO_RECIPIENTS", "ใส่ผู้รับอย่างน้อย 1 อีเมล หรือปิดการแจ้งเตือน")
    before = _view(s)
    if teams_url is not None:  # None: keep · "": remove · else: a new address
        if teams_url.strip():
            set_teams_url(db, teams_url, commit=False)
        else:
            s.teams_url_enc = s.teams_url_hint = None
    if teams_enabled is not None:
        if teams_enabled and s.teams_url_enc is None:
            raise ApiError(422, "NO_TEAMS_URL", "ใส่ที่อยู่ Workflow ของ Teams ก่อนเปิดใช้")
        s.teams_enabled = teams_enabled
    elif s.teams_url_enc is None:
        s.teams_enabled = False
    if discord_url is not None:  # None: keep · "": remove · else: a new address
        if discord_url.strip():
            set_discord_url(db, discord_url, commit=False)
        else:
            s.discord_url_enc = s.discord_url_hint = None
    if discord_enabled is not None:
        if discord_enabled and s.discord_url_enc is None:
            raise ApiError(422, "NO_DISCORD_URL", "ใส่ Webhook URL ของ Discord ก่อนเปิดใช้")
        s.discord_enabled = discord_enabled
    elif s.discord_url_enc is None:
        s.discord_enabled = False
    s.enabled, s.sender, s.recipients = enabled, clean_address(sender), to
    s.min_severity, s.on_resolve, s.updated_by_id = min_severity, on_resolve, user.id
    audit(
        db,
        "notify_settings",
        "notify_settings",
        row_id="1",
        user_id=user.id,
        diff={"before": before, "after": _view(s)},
    )
    db.commit()
    db.refresh(s)
    return s


def clean_teams_url(v: str) -> str:
    u = v.strip()
    bad = ApiError(
        422,
        "BAD_TEAMS_URL",
        "ใช้ที่อยู่ของ Teams Workflow เท่านั้น (https://….logic.azure.com/… หรือ ….powerplatform.com/…)",
    )
    if len(u) > 2000:
        raise bad
    try:
        p = urlsplit(u)
    except ValueError:
        raise bad from None
    host = (p.hostname or "").lower()
    if p.scheme != "https" or p.username or p.password or not host.endswith(TEAMS_HOSTS):
        raise bad
    return u


def set_teams_url(db: Session, url: str, *, commit: bool = True) -> None:
    s = current(db)
    u = clean_teams_url(url)
    s.teams_url_enc, s.teams_url_hint = crypto.encrypt(u, TEAMS_LABEL), u[-4:]
    if commit:
        db.commit()


def teams_url(s: NotifySettings) -> str | None:
    try:
        return crypto.decrypt(s.teams_url_enc, TEAMS_LABEL) if s.teams_url_enc else None
    except crypto.DecryptError:  # SECRET_KEY changed: Admin pastes the address again
        return None


def clean_discord_url(v: str) -> str:
    u = v.strip()
    bad = ApiError(
        422, "BAD_DISCORD_URL", "ใช้ Webhook URL ของ Discord เท่านั้น (https://discord.com/api/webhooks/…)"
    )
    if len(u) > 2000:
        raise bad
    try:
        p = urlsplit(u)
        port = p.port
    except ValueError:
        raise bad from None
    host = (p.hostname or "").lower()
    if (
        p.scheme != "https"
        or p.username
        or p.password
        or port not in (None, 443)
        or host not in DISCORD_HOSTS
        or not p.path.startswith("/api/webhooks/")
    ):
        raise bad
    return u


def set_discord_url(db: Session, url: str, *, commit: bool = True) -> None:
    s = current(db)
    u = clean_discord_url(url)
    s.discord_url_enc, s.discord_url_hint = crypto.encrypt(u, DISCORD_LABEL), u[-4:]
    if commit:
        db.commit()


def discord_url(s: NotifySettings) -> str | None:
    try:
        return crypto.decrypt(s.discord_url_enc, DISCORD_LABEL) if s.discord_url_enc else None
    except crypto.DecryptError:  # SECRET_KEY changed: Admin pastes the address again
        return None


def _view(s: NotifySettings) -> dict[str, object]:
    return {
        "discord_enabled": s.discord_enabled,
        "discord_url_hint": s.discord_url_hint,  # never the address
        "teams_enabled": s.teams_enabled,
        "teams_url_hint": s.teams_url_hint,  # never the address
        "enabled": s.enabled,
        "sender": s.sender,
        "recipients": list(s.recipients),
        "min_severity": s.min_severity,
        "on_resolve": s.on_resolve,
    }


def smtp_configured() -> bool:
    return bool(get_settings().smtp_host)


# ---- what to send -------------------------------------------------------------------------------------


def _when(t: datetime) -> str:
    local = t.astimezone(TZ)
    return f"{local:%d/%m/}{local.year + 543} {local:%H:%M}"


def _facts(db: Session, a: Alert, event: str, now: datetime) -> tuple[str, list[tuple[str, str]], str | None]:
    """The subject, the lines (label, value) and a link: what both the mail and the Teams card say."""
    from app.services import search  # here: search imports the asset service, which is heavy at start

    hit = search.lookup(db, str(a.asset_id))
    # one line: a line break in a name (Alt+Enter in an Excel cell) must never reach a mail header
    name = " ".join(hit.name.split()) if hit else "อุปกรณ์"
    where = (
        " · ".join(x for x in (hit.floor_name, hit.room_name) if x) if hit and hit.placed else "ยังไม่ได้วางบนผัง"
    )
    if event == "resolved":
        subject, state = f"[{APP}] กลับมาปกติ: {name}", "กลับมาปกติแล้ว"
    else:
        # a threshold alert (metrics_store) at the top level is "วิกฤต", not "ล่ม":
        # the device is up, one of its values is not
        word = (
            "วิกฤต"
            if a.dedup_key.startswith(("metric:", "zabbix:", "agent:", "agentwu:")) and a.severity == "down"
            else WORD.get(a.severity, a.severity)
        )
        subject, state = f"[{APP}] {word}: {name}", word
    facts = [
        ("อุปกรณ์", name),
        ("สถานะ", state),
        *([("สาเหตุ", a.detail)] if a.detail and event != "resolved" else []),
        ("ตำแหน่ง", where),
        ("เวลา", f"{_when(now)} น."),
    ]
    if event == "resolved":
        facts.append(("เริ่มเมื่อ", f"{_when(a.opened_at)} น."))
    base = get_settings().public_url.rstrip("/")
    link = (
        f"{base}/floors/{hit.floor_level}?asset={a.asset_id}"
        if base and hit and hit.placed and hit.floor_level
        else None
    )
    return subject[:300], facts, link


def _content(db: Session, a: Alert, event: str, now: datetime) -> tuple[str, str]:
    subject, facts, link = _facts(db, a, event, now)
    lines = [f"{k}: {v}" for k, v in facts]
    if link:
        lines.append(f"เปิดดูบนผัง: {link}")
    lines += ["", FOOTER]
    return subject, "\n".join(lines)


def _card(subject: str, facts: list[tuple[str, str]], link: str | None) -> str:
    """A Teams message with one Adaptive Card (what Teams Workflows' "post card" step takes)."""
    content: dict[str, Any] = {
        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
        "type": "AdaptiveCard",
        "version": "1.4",
        "body": [
            {"type": "TextBlock", "text": subject, "weight": "Bolder", "size": "Medium", "wrap": True},
            {"type": "FactSet", "facts": [{"title": k, "value": v} for k, v in facts]},
        ],
    }
    if link:
        content["actions"] = [{"type": "Action.OpenUrl", "title": "เปิดในระบบ", "url": link}]
    return json.dumps(
        {
            "type": "message",
            "attachments": [{"contentType": "application/vnd.microsoft.card.adaptive", "content": content}],
        },
        ensure_ascii=False,
    )


def _cut(v: str, n: int) -> str:
    return v if len(v) <= n else v[: n - 1] + "…"


def _discord(subject: str, facts: list[tuple[str, str]], link: str | None, tone: str, at: datetime) -> str:
    """A Discord webhook message: one embed, coloured by what happened, within Discord's limits
    (title 256 · field name 256 / value 1024 · 6000 in all), and never a ping — a device called
    "@everyone" stays text."""
    pairs = [[_cut(k, 256), _cut(v, 1024) or "-"] for k, v in facts]
    title = _cut(subject, 256)
    over = len(title) + sum(len(k) + len(v) for k, v in pairs) - 6000
    while over > 0:  # shorten the longest value until it all fits
        p = max(pairs, key=lambda x: len(x[1]))
        was = len(p[1])
        p[1] = _cut(p[1], max(1, was - over))
        over -= was - len(p[1])
    fields = [{"name": k, "value": v, "inline": False} for k, v in pairs]
    embed: dict[str, Any] = {
        "title": title,
        "color": DISCORD_COLOR[tone],
        "fields": fields,
        "timestamp": at.astimezone(UTC).isoformat(),
        "footer": {"text": APP},
    }
    if link:
        embed["url"] = link
    return json.dumps(
        {"username": APP, "embeds": [embed], "allowed_mentions": {"parse": []}}, ensure_ascii=False
    )


def queue(db: Session, a: Alert, event: str, now: datetime, *, chat: bool = True) -> NotifyOutbox | None:
    """Put a mail (and a Teams card, a Discord message) about this alert in the outbox, if Admin's settings
    say so. Returns the mail, else the first message. The caller commits. `chat=False`: email only (an alert
    group the user has not yet allowed on Teams / Discord)."""
    s = current(db)
    if RANK.get(a.severity, 0) < RANK[s.min_severity] or (event == "resolved" and not s.on_resolve):
        return None
    asset = db.get(Asset, a.asset_id)
    to = recipients_for(db, s, asset.site_id if asset else None)
    mail = s.enabled and bool(to)
    teams = chat and s.teams_enabled and s.teams_url_enc is not None
    discord = chat and s.discord_enabled and s.discord_url_enc is not None
    if not (mail or teams or discord):
        return None
    db.flush()  # the alert row exists before the mail points at it
    subject, facts, link = _facts(db, a, event, now)
    out: list[NotifyOutbox] = []
    if mail:
        _, body = _content(db, a, event, now)
        out.append(
            NotifyOutbox(
                id=uuid.uuid4(),
                alert_id=a.id,
                event=event,
                channel="email",
                sender=s.sender,
                recipients=to,
                subject=subject,
                body=body,
                next_try_at=now,
                created_at=now,
            )
        )
    if teams:
        out.append(
            NotifyOutbox(
                id=uuid.uuid4(),
                alert_id=a.id,
                event=event,
                channel="teams",
                sender="",
                recipients=[],
                subject=subject,
                body=_card(subject, facts, link),
                next_try_at=now,
                created_at=now,
            )
        )
    if discord:
        tone = "resolved" if event == "resolved" else ("down" if a.severity == "down" else "warn")
        out.append(
            NotifyOutbox(
                id=uuid.uuid4(),
                alert_id=a.id,
                event=event,
                channel="discord",
                sender="",
                recipients=[],
                subject=subject,
                body=_discord(subject, facts, link, tone, now),
                next_try_at=now,
                created_at=now,
            )
        )
    db.add_all(out)
    return out[0]


def queue_message(
    db: Session,
    event: str,
    subject: str,
    facts: list[tuple[str, str]],
    link: str | None,
    now: datetime,
    site_id: uuid.UUID | None = None,
) -> list[NotifyOutbox]:
    """A message that is not about an alert (an MA reminder…) to every channel Admin has turned on. The caller
    commits. No channel on: nothing."""
    s = current(db)
    out: list[NotifyOutbox] = []
    to = recipients_for(db, s, site_id)
    if s.enabled and to:
        body = "\n".join(f"{k}: {v}" for k, v in facts) + (f"\n\n{link}" if link else "")
        out.append(
            NotifyOutbox(
                id=uuid.uuid4(),
                event=event,
                channel="email",
                sender=s.sender,
                recipients=to,
                subject=subject,
                body=body,
                next_try_at=now,
                created_at=now,
            )
        )
    if s.teams_enabled and s.teams_url_enc is not None:
        out.append(
            NotifyOutbox(
                id=uuid.uuid4(),
                event=event,
                channel="teams",
                sender="",
                recipients=[],
                subject=subject,
                body=_card(subject, facts, link),
                next_try_at=now,
                created_at=now,
            )
        )
    if s.discord_enabled and s.discord_url_enc is not None:
        out.append(
            NotifyOutbox(
                id=uuid.uuid4(),
                event=event,
                channel="discord",
                sender="",
                recipients=[],
                subject=subject,
                body=_discord(subject, facts, link, "warn", now),
                next_try_at=now,
                created_at=now,
            )
        )
    db.add_all(out)
    return out


def queue_test(db: Session, user: User, channel: str = "email") -> NotifyOutbox:
    s = current(db)
    if channel == "discord":
        if s.discord_url_enc is None:
            raise ApiError(422, "NO_DISCORD_URL", "ยังไม่ได้ใส่ Webhook URL ของ Discord")
        now = datetime.now(UTC)
        subject = f"[{APP}] ทดสอบการแจ้งเตือนทาง Discord — {_when(now)} น."
        facts = [
            ("สั่งโดย", user.display_name),
            ("ผล", "ถ้าเห็นข้อความนี้ใน channel แปลว่าระบบส่งการแจ้งเตือนเข้า Discord ได้แล้ว"),
        ]
        m = NotifyOutbox(
            id=uuid.uuid4(),
            event="test",
            channel="discord",
            sender="",
            recipients=[],
            subject=subject,
            body=_discord(subject, facts, None, "test", now),
            next_try_at=now,
            created_at=now,
        )
        db.add(m)
        audit(
            db, "notify_test", "notify_outbox", row_id=str(m.id), user_id=user.id, diff={"channel": "discord"}
        )
        db.commit()
        db.refresh(m)
        return m
    if channel == "teams":
        if s.teams_url_enc is None:
            raise ApiError(422, "NO_TEAMS_URL", "ยังไม่ได้ใส่ที่อยู่ Workflow ของ Teams")
        now = datetime.now(UTC)
        subject = f"[{APP}] ทดสอบการแจ้งเตือนทาง Teams — {_when(now)} น."
        facts = [
            ("สั่งโดย", user.display_name),
            ("ผล", "ถ้าเห็นข้อความนี้ใน channel แปลว่าระบบส่งการแจ้งเตือนเข้า Teams ได้แล้ว"),
        ]
        m = NotifyOutbox(
            id=uuid.uuid4(),
            event="test",
            channel="teams",
            sender="",
            recipients=[],
            subject=subject,
            body=_card(subject, facts, None),
            next_try_at=now,
            created_at=now,
        )
        db.add(m)
        audit(
            db, "notify_test", "notify_outbox", row_id=str(m.id), user_id=user.id, diff={"channel": "teams"}
        )
        db.commit()
        db.refresh(m)
        return m
    if not s.recipients:
        raise ApiError(422, "NO_RECIPIENTS", "ยังไม่มีผู้รับ — ใส่อีเมลผู้รับก่อน")
    now = datetime.now(UTC)
    m = NotifyOutbox(
        id=uuid.uuid4(),
        event="test",
        sender=s.sender,
        recipients=list(s.recipients),
        subject=f"[{APP}] ทดสอบการแจ้งเตือนทางอีเมล — {_when(now)} น.",
        body="\n".join(
            [
                f"{user.display_name} สั่งส่งอีเมลทดสอบจากแท็บแจ้งเตือน",
                "ถ้าได้รับอีเมลนี้ แปลว่าระบบส่งการแจ้งเตือนถึงคุณได้แล้ว",
                "",
                f"— {APP}",
            ]
        ),
        next_try_at=now,
        created_at=now,
    )
    db.add(m)
    audit(
        db, "notify_test", "notify_outbox", row_id=str(m.id), user_id=user.id, diff={"to": list(s.recipients)}
    )
    db.commit()
    db.refresh(m)
    return m


# ---- sending ------------------------------------------------------------------------------------------


def smtp_send(m: NotifyOutbox, *, host: str, port: int, user: str, password: str, starttls: bool) -> None:
    msg = EmailMessage()
    msg["From"] = m.sender
    msg["To"] = ", ".join(m.recipients)
    msg["Subject"] = m.subject
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=m.sender.rsplit("@", 1)[-1])
    msg.set_content(m.body)
    tls = port == 465  # implicit TLS; otherwise STARTTLS
    smtp_class = smtplib.SMTP_SSL if tls else smtplib.SMTP
    kw: dict[str, Any] = {"context": tls_context()} if tls else {}
    with smtp_class(host, port, timeout=20, **kw) as smtp:
        if starttls and not tls:
            smtp.starttls(context=tls_context())
            tls = True
        if user and not tls:
            raise smtplib.SMTPException("ไม่ส่งรหัสผ่านผ่านการเชื่อมต่อที่ไม่เข้ารหัส: เปิด SMTP_STARTTLS หรือใช้ port 465")
        if user:
            smtp.login(user, password)
        smtp.send_message(msg)


def teams_post(m: NotifyOutbox, url: str) -> None:
    """POST the card; a 2xx is sent. Never follows a redirect (the card only ever goes to Admin's address)."""
    with httpx.Client(
        timeout=10, follow_redirects=False, transport=TEAMS_TRANSPORT, trust_env=False, verify=tls_context()
    ) as c:
        r = c.post(url, content=m.body.encode(), headers={"Content-Type": "application/json"})
    if not 200 <= r.status_code < 300:
        raise TeamsError(f"Teams ตอบ {r.status_code}")


class TeamsError(Exception):
    """Teams answered, but not with a 2xx."""


class DiscordError(Exception):
    """Discord answered, but not with a 2xx: try again later."""


class DiscordGone(DiscordError):
    """401/403/404: the webhook was deleted or the address is wrong — trying again cannot help."""


class DiscordRateLimited(DiscordError):
    """429: wait `seconds` before the next message to this webhook."""

    def __init__(self, seconds: float) -> None:
        super().__init__(f"Discord ตอบ 429: ส่งถี่เกินไป รอ {math.ceil(seconds)} วินาที")
        self.seconds = seconds


def discord_post(m: NotifyOutbox, url: str) -> None:
    """POST the message with `?wait=true` (Discord then says whether it was posted).
    Never follows a redirect."""
    with httpx.Client(
        timeout=10, follow_redirects=False, transport=DISCORD_TRANSPORT, trust_env=False, verify=tls_context()
    ) as c:
        r = c.post(
            url,
            params={"wait": "true"},
            content=m.body.encode(),
            headers={"Content-Type": "application/json"},
        )
    if 200 <= r.status_code < 300:
        return
    if r.status_code in (401, 403, 404):
        raise DiscordGone(f"Discord ตอบ {r.status_code}: {DISCORD_GONE}")
    if r.status_code == 429:
        raise DiscordRateLimited(_retry_after(r))
    raise DiscordError(f"Discord ตอบ {r.status_code}")


def _retry_after(r: httpx.Response) -> float:
    """Seconds from the JSON body's `retry_after`, else the Retry-After header; 5 if neither is readable."""
    try:
        v = float(r.json().get("retry_after"))
    except (ValueError, TypeError, AttributeError):
        try:
            v = float(r.headers.get("retry-after", ""))
        except ValueError:
            v = 5.0
    return min(max(v, 1.0), 3600.0)


def _send_with_settings(m: NotifyOutbox) -> None:
    c = get_settings()
    smtp_send(
        m,
        host=c.smtp_host,
        port=c.smtp_port,
        user=c.smtp_user,
        password=c.smtp_password,
        starttls=c.smtp_starttls,
    )


def deliver(
    db: Session,
    now: datetime,
    *,
    send: Callable[[NotifyOutbox], None] = _send_with_settings,
    configured: bool | None = None,
    limit: int = 20,
    post: Callable[[NotifyOutbox, str], None] | None = None,
    post_discord: Callable[[NotifyOutbox, str], None] | None = None,
) -> dict[str, int]:
    """Send what is due, one commit per mail (a crash between sending and committing re-sends that one mail).

    A server problem ends the round (see THIS_MAIL); the mails after it wait for the next tick untouched.
    Returns the counts."""
    done = {"sent": 0, "failed": 0}
    stale = db.scalars(
        select(NotifyOutbox).where(NotifyOutbox.status == "pending", NotifyOutbox.created_at < now - EXPIRE)
    ).all()
    for m in stale:
        m.status, m.last_error = (
            "expired",
            (m.last_error + " · " if m.last_error else "") + "ไม่ได้ส่งภายใน 1 ชั่วโมง",
        )
    if stale:
        db.commit()
    due = list(
        db.scalars(
            select(NotifyOutbox)
            .where(
                NotifyOutbox.status == "pending",
                or_(NotifyOutbox.next_try_at.is_(None), NotifyOutbox.next_try_at <= now),
            )
            .order_by(NotifyOutbox.created_at)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
    )
    if not due:
        db.rollback()
        return done
    cards = [m for m in due if m.channel == "teams"]
    hooks = [m for m in due if m.channel == "discord"]
    due = [m for m in due if m.channel == "email"]
    _deliver_teams(db, cards, now, done, post or teams_post)
    _deliver_discord(db, hooks, now, done, post_discord or discord_post)
    if not due:
        db.rollback()
        return done
    if not (smtp_configured() if configured is None else configured):
        for m in due:
            m.last_error = "ยังไม่ได้ตั้งค่า SMTP ใน backend/.env (SMTP_HOST, SMTP_USER, SMTP_PASSWORD)"
            m.next_try_at = now + timedelta(minutes=1)
        db.commit()
        return done
    for m in due:
        server_down = False
        try:
            send(m)
        except THIS_MAIL as e:
            _failed(m, e, now, done)
        except OSError as e:  # smtplib.SMTPException is an OSError too: connection, timeout, login
            _failed(m, e, now, done)
            server_down = True
        else:
            m.status, m.sent_at, m.attempts = "sent", now, m.attempts + 1
            done["sent"] += 1
        db.commit()
        if server_down:
            break
    db.rollback()  # the rows not reached this round: release their locks
    return done


def _deliver_teams(
    db: Session,
    cards: list[NotifyOutbox],
    now: datetime,
    done: dict[str, int],
    post: Callable[[NotifyOutbox, str], None],
) -> None:
    """Teams cards first, each committed on its own; a network problem ends the Teams round (not email's)."""
    if not cards:
        return
    url = teams_url(current(db))
    for m in cards:
        if url is None:
            m.last_error = "ยังไม่ได้ใส่ที่อยู่ Workflow ของ Teams (หรือ SECRET_KEY เปลี่ยน — ใส่ใหม่)"
            m.next_try_at = now + timedelta(minutes=1)
            db.commit()
            continue
        try:
            post(m, url)
        except TeamsError as e:
            _failed(m, e, now, done)
        except httpx.HTTPError as e:
            _failed(m, TeamsError(f"ส่งเข้า Teams ไม่ได้ ({type(e).__name__})"), now, done)
            db.commit()
            break
        else:
            m.status, m.sent_at, m.attempts = "sent", now, m.attempts + 1
            done["sent"] += 1
        db.commit()


def _deliver_discord(
    db: Session,
    rows: list[NotifyOutbox],
    now: datetime,
    done: dict[str, int],
    post: Callable[[NotifyOutbox, str], None],
) -> None:
    """Discord messages, each committed on its own. A 429 or a network problem ends the Discord round (the
    whole webhook is limited or unreachable); a webhook Discord no longer knows fails the message for good."""
    if not rows:
        return
    url = discord_url(current(db))
    for m in rows:
        if url is None:
            m.last_error = "ยังไม่ได้ใส่ Webhook URL ของ Discord (หรือ SECRET_KEY เปลี่ยน — ใส่ใหม่)"
            m.next_try_at = now + timedelta(minutes=1)
            db.commit()
            continue
        stop = False
        try:
            post(m, url)
        except DiscordGone as e:
            m.attempts += 1
            m.status, m.last_error = "failed", str(e)[:500]
            done["failed"] += 1
        except DiscordRateLimited as e:  # not the message's fault: not counted as an attempt
            m.last_error = str(e)
            m.next_try_at = now + timedelta(seconds=math.ceil(e.seconds))
            stop = True
        except DiscordError as e:
            _failed(m, e, now, done)
        except httpx.HTTPError as e:
            _failed(m, DiscordError(f"ส่งเข้า Discord ไม่ได้ ({type(e).__name__})"), now, done)
            stop = True
        else:
            m.status, m.sent_at, m.attempts = "sent", now, m.attempts + 1
            done["sent"] += 1
        db.commit()
        if stop:
            break


def _failed(m: NotifyOutbox, e: Exception, now: datetime, done: dict[str, int]) -> None:
    m.attempts += 1
    m.last_error = f"{type(e).__name__}: {e}"[:500]
    if m.attempts >= MAX_ATTEMPTS:
        m.status = "failed"
        done["failed"] += 1
    else:
        m.next_try_at = now + timedelta(minutes=BACKOFF_MIN[min(m.attempts, len(BACKOFF_MIN)) - 1])


def log(db: Session, limit: int = 30) -> list[NotifyOutbox]:
    return list(db.scalars(select(NotifyOutbox).order_by(NotifyOutbox.created_at.desc()).limit(limit)))
