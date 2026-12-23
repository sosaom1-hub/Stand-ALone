"""Blank templates and bulk imports: download → fill in Excel → upload → preview → commit.

A kind is its columns (the Thai header the template writes, the other names the importer also takes, whether
it is needed, the values allowed) plus the module's own input model and create service: a row is checked
exactly as the module's form is, and saved through the same service (audit, history). An import only adds: a
row that is already there is skipped, never changed. Stateless like the repair import: the preview and the
commit read the same file, and the commit takes a backup first.

The template's row 2 is a sample whose first cell starts with "ตัวอย่าง"; every importer skips such a row.
"""

from __future__ import annotations

import io
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from openpyxl import Workbook, load_workbook  # type: ignore[import-untyped]
from openpyxl.styles import Font, PatternFill  # type: ignore[import-untyped]
from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import User

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 5000
SAMPLE = "ตัวอย่าง"
YES = {"ใช่", "yes", "y", "true", "1", "มี", "✓"}
NO = {"ไม่", "ไม่ใช่", "no", "n", "false", "0", "ไม่มี"}


@dataclass(frozen=True)
class Col:
    field: str
    header: str
    aliases: tuple[str, ...] = ()
    required: bool = False
    choices: dict[str, str] | None = None  # value → Thai label; either is accepted
    sample: Any = ""
    note: str = ""
    yes_no: bool = False
    text: bool = False  # a code or a number kept as text: Excel's 21 → "21"


@dataclass(frozen=True)
class Kind:
    key: str
    title: str
    perm: str
    cols: tuple[Col, ...]
    model: type[BaseModel] | None = None  # None: a template for an importer that lives elsewhere
    create: Callable[[Session, User, dict[str, Any]], Any] | None = None
    exists: Callable[[Session, dict[str, Any]], bool] | None = None
    same: Callable[[dict[str, Any]], tuple[Any, ...]] = lambda b: ()  # rows alike in a file: one is an error
    label: Callable[[dict[str, Any]], str] = lambda b: ""
    notes: tuple[str, ...] = ()
    values: Callable[[Session], tuple[str, list[tuple[str, str]]]] | None = None  # allowed values (DB)


def norm(s: object) -> str:
    return "".join(str(s).replace("*", "").split()).casefold()


def is_sample(first: object) -> bool:
    return isinstance(first, str) and first.strip().startswith(SAMPLE)


# ---- the template ------------------------------------------------------------------------------------------


def template(kind: Kind, db: Session | None = None) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "ข้อมูล"
    ws.append([f"{c.header} *" if c.required else c.header for c in kind.cols])
    ws.append([c.sample for c in kind.cols])
    bold, grey = Font(bold=True), PatternFill("solid", fgColor="EEEEEE")
    for cell in ws[1]:
        cell.font = bold
    for cell in ws[2]:
        cell.fill = grey
    for i, c in enumerate(kind.cols, 1):
        ws.column_dimensions[ws.cell(1, i).column_letter].width = max(14, len(c.header) + 6)
        if isinstance(c.sample, date):
            ws.cell(2, i).number_format = "yyyy-mm-dd"
    ws.freeze_panes = "A2"

    info = wb.create_sheet("คำอธิบาย")
    info.append([f"Template นำเข้า{kind.title}"])
    info["A1"].font = bold
    info.append([f'แถว 2 ของแผ่น "ข้อมูล" เป็นตัวอย่าง (ช่องแรกขึ้นต้นด้วย "{SAMPLE}") — ระบบข้ามให้ ลบหรือปล่อยไว้ก็ได้'])
    info.append(["ช่องที่มี * ต้องกรอก · วันที่ใช้รูปแบบ ปปปป-ดด-วว (ค.ศ.) หรือช่องวันที่ของ Excel"])
    for n in kind.notes:
        info.append([n])
    info.append([])
    info.append(["หัวคอลัมน์", "จำเป็น", "ค่าที่ใช้ได้", "คำอธิบาย"])
    for cell in info[info.max_row]:
        cell.font = bold
    for c in kind.cols:
        allowed = " · ".join(c.choices.values()) if c.choices else "ใช่ / ไม่" if c.yes_no else ""
        info.append([c.header, "ใช่" if c.required else "", allowed, c.note])
    if kind.values and db is not None:
        title, pairs = kind.values(db)
        info.append([])
        info.append([title])
        info[info.max_row][0].font = bold
        for pair in pairs:
            info.append(list(pair))
    for letter, width in zip("ABCD", (24, 8, 48, 60), strict=True):
        info.column_dimensions[letter].width = width
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---- reading a file ----------------------------------------------------------------------------------------


@dataclass
class Row:
    row: int
    status: str  # new | exists | error
    label: str = ""
    problems: list[str] = field(default_factory=list)
    body: dict[str, Any] = field(default_factory=dict)


@dataclass
class Report:
    rows: list[Row] = field(default_factory=list)
    unknown_headers: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    created: int = 0
    backup: str | None = None

    def count(self, status: str) -> int:
        return sum(1 for r in self.rows if r.status == status)


def _cell(c: Col, v: Any) -> Any:
    if isinstance(v, str):
        v = v.strip()
        if v == "":
            return None
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.date()
    if c.yes_no and not isinstance(v, bool):
        t = str(v).casefold()
        return True if t in YES else False if t in NO else v
    if c.text and isinstance(v, int | float):
        return str(int(v)) if float(v).is_integer() else str(v)
    if c.choices:
        t = norm(v)
        for value, th in c.choices.items():
            if t in (norm(value), norm(th)):
                return value
        raise ValueError(f'{c.header}: ไม่มีค่า "{v}" — ใช้ {" / ".join(c.choices.values())}')
    return v


def _why(e: ValidationError, kind: Kind) -> list[str]:
    head = {c.field: c.header for c in kind.cols}
    out = []
    for x in e.errors():
        name = head.get(str(x["loc"][0]), str(x["loc"][0])) if x["loc"] else "แถวนี้"
        bad = f"{name}: ค่าไม่ถูกต้อง ({x['input']!s:.40})"
        out.append(f"{name}: ต้องกรอก" if x["type"] == "missing" else bad)
    return out


def read(db: Session, kind: Kind, data: bytes) -> Report:
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise ApiError(422, "BAD_FILE", "อ่านไฟล์ไม่ได้ — ใช้ไฟล์ .xlsx จาก Template") from None
    ws = wb["ข้อมูล"] if "ข้อมูล" in wb.sheetnames else wb.worksheets[0]
    rows = ws.iter_rows(values_only=True)
    names = {norm(n): c for c in kind.cols for n in (c.header, c.field, *c.aliases)}
    rep = Report()
    header: list[Col | None] = []
    for raw in rows:
        if any(v not in (None, "") for v in raw):
            header = [names.get(norm(v)) if v not in (None, "") else None for v in raw]
            rep.unknown_headers = [str(v) for v in raw if v not in (None, "") and norm(v) not in names]
            break
    have = {c.field for c in header if c}
    rep.missing = [c.header for c in kind.cols if c.required and c.field not in have]
    seen: dict[tuple[str, ...], int] = {}
    for n, raw in enumerate(rows, 2):
        cells = [v for v in raw if v not in (None, "")]
        if not cells or is_sample(cells[0]):
            continue
        if len(rep.rows) >= MAX_ROWS:
            raise ApiError(422, "TOO_MANY_ROWS", f"ไฟล์มีเกิน {MAX_ROWS:,} แถว — แบ่งไฟล์ก่อนนำเข้า")
        r = Row(n, "new")
        body: dict[str, Any] = {}
        for c, v in zip(header, raw, strict=False):
            if c is None:
                continue
            try:
                val = _cell(c, v)
            except ValueError as e:
                r.problems.append(str(e))
                continue
            if val is not None:
                body[c.field] = val
        r.label = kind.label(body)
        if kind.model is not None and not r.problems:
            try:
                r.body = kind.model.model_validate(body).model_dump()
            except ValidationError as e:
                r.problems += _why(e, kind)
        if r.problems:
            r.status = "error"
        else:
            key = tuple(norm(v) for v in kind.same(r.body))
            if key and key in seen:
                r.status, r.problems = "error", [f"ซ้ำกับแถว {seen[key]} ในไฟล์"]
            else:
                seen[key] = n
                if kind.exists and kind.exists(db, r.body):
                    r.status = "exists"
        rep.rows.append(r)
    return rep


def run(db: Session, kind: Kind, data: bytes, user: User, commit: bool) -> Report:
    """The preview; with `commit`, a backup and then the new rows, each through the module's own service."""
    from app.services import imports

    rep = read(db, kind, data)
    if not commit:
        return rep
    if rep.missing:
        raise ApiError(422, "MISSING_COLUMNS", f"ไฟล์ไม่มีคอลัมน์ที่ต้องกรอก: {', '.join(rep.missing)}")
    new = [r for r in rep.rows if r.status == "new"]
    if not new or kind.create is None:
        return rep
    rep.backup = imports.backup(db, user)
    for r in new:
        try:
            kind.create(db, user, dict(r.body))
            rep.created += 1
        except ApiError as e:  # the service's own check (e.g. a duplicate made meanwhile): this row only
            db.rollback()
            r.status, r.problems = "error", [e.message]
    return rep
