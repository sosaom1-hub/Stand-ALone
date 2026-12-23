"""VA test accounts: `va-<role>`, made by `python -m app.dbops va-accounts`, close by
themselves and, with VA_ALLOW_IPS set, sign in only from the testers' addresses. They still meet the
throttle and the lock."""

import ipaddress
from datetime import datetime

from app.config import get_settings
from app.models import User

PREFIX = "va-"


def is_va(user: User) -> bool:
    return user.username.startswith(PREFIX)


def expired(user: User, now: datetime) -> bool:
    # shortcut: only va-* accounts ever get expires_at (the column is deferred: others never load it);
    # check every account here if expiry is ever offered for ordinary users
    return is_va(user) and user.expires_at is not None and user.expires_at <= now


def ip_allowed(user: User, ip: str | None) -> bool:
    allow = [x.strip() for x in get_settings().va_allow_ips.split(",") if x.strip()]
    if not allow or not is_va(user):
        return True
    if ip is None:
        return False
    addr = ipaddress.ip_address(ip)
    return any(addr in ipaddress.ip_network(x, strict=False) for x in allow)
