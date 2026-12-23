"""Turning FM-IT-01-01 cells into clean values. Pure functions; no database."""

import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

JUNK = {"", "-", "--", "#n/a", "#value!", "#ref!", "#name?", "#div/0!", "n/a", "none"}
CODE = re.compile(r"^(IT|EQ)\d{4}-\d{2}-\d{4}$")
BE_OFFSET = 543  # Buddhist era: years above 2400 are พ.ศ.

Site = Literal["hq", "other", "review"]
HQ_ALIASES = ("head office", "สำนักงานใหญ่", "stock it", "it")


class BadValue(ValueError):
    """A cell that is present but can't be read; reported, never guessed."""


def text(v: Any) -> str | None:
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = re.sub(r"\s+", " ", str(v)).strip()
    return None if s.casefold() in JUNK else s


def serial(v: Any) -> str | None:
    s = text(v)
    if s is None or s.strip("0") == "":
        return None
    return s.upper()


def asset_code(v: Any) -> str | None:
    s = text(v)
    if s is None:
        return None
    s = s.upper().replace(" ", "")
    return s if CODE.match(s) else None


def _be(y: int) -> int:
    return y - BE_OFFSET if y > 2400 else y


def to_date(v: Any) -> date | None:
    if isinstance(v, datetime | date):
        d = v.date() if isinstance(v, datetime) else v
        return d.replace(year=_be(d.year)) if d.year > 2400 else d
    s = text(v)
    if s is None:
        return None
    m = re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})", s)
    if m:
        a, b, y = int(m[1]), int(m[2]), int(m[3])
        y = _be(y + 2000 if y < 100 else y)
        day, month = (b, a) if a <= 12 < b else (a, b)  # dd/mm unless that can't be right
        try:
            return date(y, month, day)
        except ValueError:
            pass
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?", s)
    if m:
        try:
            return date(_be(int(m[1])), int(m[2]), int(m[3]))
        except ValueError:
            pass
    raise BadValue(f"อ่านวันที่ไม่ได้: {s}")


def price(v: Any) -> Decimal | None:
    if isinstance(v, int | float | Decimal) and not isinstance(v, bool):
        if not v:
            return None
        if v < 0:
            raise BadValue(f"ราคาติดลบ: {v}")
        return Decimal(int(v)) if float(v).is_integer() else Decimal(str(v))
    s = text(v)
    if s is None:
        return None
    s = s.replace("฿", "").replace(",", "").replace("บาท", "").strip().rstrip("+").strip()  # "30,000++"
    try:
        d = Decimal(s)
    except InvalidOperation:
        raise BadValue(f"อ่านราคาไม่ได้: {v}") from None
    if d < 0:
        raise BadValue(f"ราคาติดลบ: {v}")
    return d or None


def site_of(v: Any) -> Site:
    """Head office or not, from a location / user / warehouse cell."""
    s = text(v)
    if s is None:
        return "review"
    low = s.casefold()
    for alias in HQ_ALIASES:
        if low == alias or (low.startswith(alias) and not low[len(alias)].isalnum()):
            return "hq"
    return "other"
