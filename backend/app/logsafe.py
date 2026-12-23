"""No password, token, cookie or webhook secret reaches a log.

Installed as the log-record factory, so it covers every logger: uvicorn's access log (query strings), httpx
(it logs each request's URL — a Discord/Teams webhook URL is itself the secret) and the app's own.
shortcut: tracebacks (exc_info) are not scanned; upgrade if a secret ever shows up in one.
"""

import logging
import re
from typing import Any

_KEY = re.compile(
    r"(?i)\b(password|passwd|pwd|secret|token|csrf[_-]?token|api[_-]?key|access[_-]?key|sig|"
    r"itops_session|authorization|cookie)\b"
    r"(\s*[\"']?\s*[:=]\s*[\"']?\s*)(?:(?:Bearer|Basic)\s+)?[^\s\"'&,;]+"
)
_WEBHOOK = re.compile(r"(/api/webhooks/\d+/)[^\s/?\"']+")


def redact(text: str) -> str:
    return _WEBHOOK.sub(r"\1***", _KEY.sub(r"\1\2***", text))


def _clean(value: Any) -> Any:
    return redact(value) if isinstance(value, str) else value


def _scrub(rec: logging.LogRecord) -> None:
    try:
        full = rec.getMessage()
    except Exception:  # a broken format string: leave it for logging to report
        return
    safe = redact(full)
    if safe == full:
        return
    # Keep the args' shape when cleaning them is enough (uvicorn's access formatter unpacks them) …
    if isinstance(rec.args, tuple):
        rec.args = tuple(_clean(a) for a in rec.args)
    elif isinstance(rec.args, dict):
        rec.args = {k: _clean(v) for k, v in rec.args.items()}
    try:
        fits = rec.getMessage() == safe
    except Exception:  # the cleaned args no longer fit the template
        fits = False
    if not fits:  # … otherwise the secret sits across the template and an arg: keep only the cleaned text
        rec.msg, rec.args = safe, ()


_installed = False


def install() -> None:
    global _installed
    if _installed:
        return
    make = logging.getLogRecordFactory()

    def factory(*args: Any, **kwargs: Any) -> logging.LogRecord:
        rec = make(*args, **kwargs)
        _scrub(rec)
        return rec

    logging.setLogRecordFactory(factory)
    _installed = True
