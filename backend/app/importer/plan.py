"""FM-IT-01-01 workbook → import plan. Pure: no database, nothing written.

The workbook is a hand-kept register, so the reader is forgiving about layout (header row found by
name, blocks side by side, a missing "No.") and strict about values (a cell it can't read is reported,
never guessed). Rows are merged by serial; the sheet listed first in SHEETS wins a clash.
"""

import io
import re
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

import openpyxl  # type: ignore[import-untyped]  # no stubs; only load_workbook is used

from app.importer.values import BadValue, Site, asset_code, price, serial, site_of, text, to_date

Rows = list[tuple[Any, ...]]


def norm(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip().casefold()


# header (normalised) → target. "x.<key>" lands in `extra`.
HEADERS: dict[str, str] = {
    "band": "vendor",
    "brand": "vendor",
    "name": "vendor",
    "model": "model",
    "รุ่น": "model",
    "service tag. / sn": "serial",
    "serial number": "serial",
    "serail number": "serial",
    "หมายเลขเครื่อง": "serial",
    "service tag.": "service_tag",
    "cpu": "x.cpu",
    "warranty expire": "warranty_end",
    "pc name": "hostname",
    "ราคา": "purchase_price",
    "price": "purchase_price",
    "devices type": "type",
    "type": "type",
    "monitor type": "type",
    "รายละเอียด": "type",
    "ผู้ถือครอง ณ ปัจจุบัน": "custodian",
    "user": "custodian",
    "mail": "x.custodian_email",
    "location": "site",
    "where house/floor": "site",
    "สถานี": "site2",
    "status": "status",
    "anydesk": "x.anydesk_id",
    "fix asset": "asset_code",
    "id ทรัพย์สิน": "asset_code",
    "id": "asset_code",
    "รหัสทรพย์สิน": "asset_code",
    "รหัสทรัพย์สิน": "asset_code",
    "อ้างอิงใบกำกับภาษี": "invoice_no",  # own columns since 2026-11-12 (user)
    "เลขที่ใบกำกับ": "invoice_no",
    "ใบกำกับภาษี": "invoice_no",
    "วันที่ใบกำกับภาษี": "invoice_date",
    "receive date": "x.received_on",
    "วันที่รับ": "x.received_on",
    "วันที่รับของ": "x.received_on",
    "ipv4": "ip_address",
    "ip address": "ip_address",
    "description": "notes",
    "หมายเหตุ": "notes",
    "capacity": "x.capacity",
    "history": "x.history",
    "room": "x.room",
    "ติดตั้งที่เครื่อง": "installed_in",
    "เลขที่สัญญาเช่า": "lease_contract",
    "วันที่เริ่มต้นสัญญาเช่า": "lease_start",
    "ระยะเวลาเช่า (เดือน)": "lease_months",
}
PREFIX_HEADERS = {"หมายเลขใบกำกับ": "invoice_no", "วันที่เริ่มต้นสัญญาเช่": "lease_start"}
NO_HEADERS = {"no", "no.", "ลำดับ"}
DATE_EXTRA = {"x.received_on"}

TYPES: dict[str, str] = {
    "notebook": "laptop",
    "laptop": "laptop",
    "pc": "pc",
    "mini pc": "pc",
    "server": "server",
    "pc monitor": "monitor",
    "cctv monitor": "monitor",
    "monitor": "monitor",
    "mouse": "mouse",
    "keyboard": "keyboard",
    "remote": "remote",
    "cd external": "optical_drive",
    "external storage": "storage_external",
    "hdd": "storage_external",
    "nas": "storage",
    "switch": "switch",
    "access point": "access_point",
    "ap": "access_point",
    "wi-fi": "access_point",
    "wireless extend": "access_point",
    "fortigate": "firewall",
    "firewall": "firewall",
    "ups": "ups",
    "rack": "rack",
    "ตุ้ rack": "rack",
    "ตู้ rack": "rack",
    "microphone": "microphone",
    "wireless microphone": "microphone",
    "speakerphone": "microphone",
    "webcam": "webcam",
    "wabcam": "webcam",
    "usb camera": "webcam",
    "cctv": "cctv",
    "dvr": "nvr",
    "nvr": "nvr",
    "เครื่องแสกนหน้า": "face_scanner",
    "เครื่องสแกนหน้า": "face_scanner",
    "เครื่องสแกนลายนิ้วมือ": "door_access",
    "เครื่องสแกนนิ้ว": "door_access",
    "phone": "smartphone",
    "โทรทัศน์": "tv_display",
    "printer": "printer",
    "router": "router_4g",
    "drone": "drone",
    "tablet": "tablet",
    "ipad": "tablet",
    "gpu": "gpu",
}
BLOCK_TYPES = {"storage": "storage_external", "routers": "router_4g", "portable device": "tablet"}
STATUS: dict[str, str | None] = {
    "active": "in_use",
    "instock": "spare",
    "standby": "spare",
    "sell": "disposed",
    "wait for buy": None,
}


@dataclass(frozen=True)
class SheetSpec:
    name: str
    type_code: str | None = None  # default when the row has no type
    is_asset: bool = True
    not_asset_reason: str | None = None  # written into notes
    pc: bool = False  # "Service Tag. / SN" is also the service tag
    user_is_site: bool = False  # the "User" column names a site / department
    site_default: str | None = None  # sheets with no site column at all


# Priority order: earlier sheets win when the same serial appears twice.
SHEETS = [
    SheetSpec("USER Matrix", pc=True),
    SheetSpec("PC", pc=True),
    SheetSpec("PC Asset", pc=True),
    SheetSpec("Monitor", "monitor"),
    SheetSpec("AllPrinter", "printer"),
    SheetSpec("UPS", "ups", user_is_site=True),
    SheetSpec("CCTV+ Time Lapse", "cctv", user_is_site=True),
    SheetSpec("Devices"),
    SheetSpec("Devices (คุมนอก)", is_asset=False, not_asset_reason="คุมนอกทะเบียน"),
    SheetSpec("VGA Card", "gpu", site_default="Stock IT"),  # cards sit in machines at head office
]
LEASE_SHEET = "printer(fujifilm)"
FLOOR_SHEET = re.compile(r"^(i{1,3}|iv|v)\s*floor$")
ROMAN = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5}


@dataclass
class Issue:
    sheet: str
    row: int
    field: str
    value: str
    reason: str
    level: str  # "error" | "review" | "warn"
    key: str | None = None


@dataclass
class Conflict:
    key: str
    field: str
    kept: str
    other: str
    kept_from: str
    other_from: str


@dataclass
class Item:
    key: str
    name: str
    type_code: str
    is_asset: bool
    lifecycle: str
    site: Site
    fields: dict[str, Any] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)
    floor_level: int | None = None
    installed_in: str | None = None
    review: list[str] = field(default_factory=list)
    followups: list[str] = field(default_factory=list)  # to do after import; doesn't hold the item back
    store: bool = False  # not an IT device (lens, tripod, RAM…): kept in the store room (user, 2026-11-11)


@dataclass
class SheetSummary:
    rows: int = 0
    create: int = 0
    merged: int = 0
    skipped_offsite: int = 0
    skipped: int = 0
    review: int = 0
    errors: int = 0


@dataclass
class Plan:
    items: list[Item]
    summary: dict[str, SheetSummary]
    issues: list[Issue]
    conflicts: list[Conflict]

    def item(self, key: str) -> Item:
        for i in self.items:
            if i.key == key:
                return i
        raise KeyError(key)


def read_xlsx(data: bytes) -> dict[str, Rows]:
    """Every sheet's cell values (formulas already evaluated by Excel)."""
    if not zipfile.is_zipfile(io.BytesIO(data)):
        raise BadValue("ไฟล์ไม่ใช่ .xlsx — ถ้าเป็น CSV ให้ Save As เป็น Excel (.xlsx) หรือ 'CSV UTF-8'")
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        return {ws.title: [tuple(r) for r in ws.iter_rows(values_only=True)] for ws in wb.worksheets}
    finally:
        wb.close()


# --- layout ----------------------------------------------------------------------------------------


@dataclass
class Block:
    header_row: int  # 0-based
    cols: dict[str, list[int]]  # target → column indexes
    start: int
    end: int
    title: str | None


def _target(h: str) -> str | None:
    if h in HEADERS:
        return HEADERS[h]
    return next((t for p, t in PREFIX_HEADERS.items() if h.startswith(p)), None)


def find_blocks(rows: Rows) -> list[Block]:
    """The header row is the first of the top six with two or more known headers; a "No"/"ลำดับ" column
    starts a new block, so tables placed side by side are read separately."""
    for r, row in enumerate(rows[:6]):
        heads = [norm(v) for v in row]
        if sum(1 for h in heads if _target(h)) < 2:
            continue
        starts = [i for i, h in enumerate(heads) if h in NO_HEADERS] or [0]
        if starts[0] > 0 and any(_target(h) for h in heads[: starts[0]]):
            starts.insert(0, 0)
        bounds = [*starts[1:], len(heads)]
        blocks = []
        for s, e in zip(starts, bounds, strict=True):
            cols: dict[str, list[int]] = {}
            for i in range(s, e):
                t = _target(heads[i])
                if t:
                    cols.setdefault(t, []).append(i)
            above = rows[r - 1] if r > 0 else ()
            title = next((text(above[i]) for i in range(s, min(e, len(above))) if text(above[i])), None)
            blocks.append(Block(r, cols, s, e, title))
        return blocks
    return []


def _detect_code_column(rows: Rows, b: Block) -> None:
    """Some sheets keep the asset code under an odd header ("8", "Room"); spot it by its values."""
    if b.cols.get("asset_code"):
        return
    body = rows[b.header_row + 1 :]
    for i in range(b.start, b.end):
        vals = [r[i] for r in body if i < len(r) and text(r[i])]
        if vals and sum(1 for v in vals if asset_code(v)) * 2 >= len(vals):
            b.cols["asset_code"] = [i]
            for cols in b.cols.values():
                if i in cols and cols is not b.cols["asset_code"]:
                    cols.remove(i)
            return


# --- rows → items ----------------------------------------------------------------------------------


class _Row:
    def __init__(self, sheet: str, n: int, row: tuple[Any, ...], b: Block, issues: list[Issue]) -> None:
        self.sheet, self.n, self.row, self.b, self.issues = sheet, n, row, b, issues

    def raw(self, target: str) -> Any:
        for i in self.b.cols.get(target, []):
            if i < len(self.row) and text(self.row[i]) is not None:
                return self.row[i]
        return None

    def read(self, target: str, conv: Callable[[Any], Any]) -> Any:
        v = self.raw(target)
        try:
            return conv(v)
        except BadValue as e:
            self.issues.append(Issue(self.sheet, self.n, target, str(text(v)), str(e), "error"))
            return None


def _json(v: Any) -> Any:
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, Decimal):
        return str(v)
    return v


def _name(f: dict[str, Any], type_code: str) -> str:
    if f.get("hostname"):
        return str(f["hostname"])
    vendor, model = f.get("vendor") or "", f.get("model") or ""
    if model and model.casefold() in vendor.casefold():
        model = ""
    return " ".join(x for x in (vendor, model) if x) or type_code


def _row_item(spec: SheetSpec, r: _Row, plan: Plan) -> Item | None:
    """One row as an item, or None when it is blank / out of scope (counted in the summary)."""
    s = plan.summary[spec.name]
    key = r.read("serial", serial)
    vendor, model = r.read("vendor", text), r.read("model", text)
    if not (key or vendor or model):
        return None  # blank line or a formula tail
    s.rows += 1
    f: dict[str, Any] = {"vendor": vendor, "model": model, "serial_no": key}
    if spec.pc:
        f["service_tag"] = key
    elif r.read("service_tag", serial):
        f["service_tag"] = r.read("service_tag", serial)
    f["asset_code"] = r.read("asset_code", asset_code)
    f["hostname"] = r.read("hostname", text)
    f["custodian"] = r.read("custodian", text)
    f["warranty_end"] = r.read("warranty_end", to_date)
    f["invoice_no"] = r.read("invoice_no", text)
    f["invoice_date"] = r.read("invoice_date", to_date)
    # the register has no purchase date of its own: the invoice date is the closest thing
    f["purchase_date"] = r.read("purchase_date", to_date) or f["invoice_date"]
    raw_price, price_note = r.raw("purchase_price"), None
    try:
        f["purchase_price"] = price(raw_price)
    except BadValue:  # text typed into the price column: keep it as a note (user, 2026-11-11)
        f["purchase_price"] = None
        price_note = text(raw_price)
    f["ip_address"] = r.read("ip_address", text)
    f["notes"] = r.read("notes", text)
    f = {k: v for k, v in f.items() if v is not None}
    extra: dict[str, Any] = {}
    if price_note:
        extra["price_note"] = price_note
    for t in r.b.cols:
        if t.startswith("x."):
            v = r.read(t, to_date if t in DATE_EXTRA else text)
            if v is not None:
                extra[t[2:]] = _json(v)

    # lifecycle
    lifecycle = "in_use"
    if "status" in r.b.cols:
        st = r.read("status", text)
        if st is None:
            r.issues.append(Issue(spec.name, r.n, "status", "", "ไม่มีสถานะ — ถือว่าใช้งาน", "warn", key))
        elif norm(st) in STATUS:
            mapped = STATUS[norm(st)]
            if mapped is None:
                s.skipped += 1
                return None
            lifecycle = mapped
        else:
            r.issues.append(Issue(spec.name, r.n, "status", st, "ไม่รู้จักสถานะ — ถือว่าใช้งาน", "warn", key))

    # type — anything that isn't an IT device is still imported, as a store-room item
    raw_type = r.read("type", text)
    type_code = TYPES.get(norm(raw_type)) if raw_type else None
    store = False
    if type_code is None:
        type_code = spec.type_code if not raw_type or spec.type_code in ("monitor", "cctv") else None
        type_code = type_code or BLOCK_TYPES.get(norm(r.b.title))
        if type_code is None:
            type_code, store = "other", True
            if raw_type:
                extra["kind"] = raw_type

    # head office?
    site_raw = r.raw("site") or (r.raw("custodian") if spec.user_is_site else None) or spec.site_default
    site = site_of(site_raw)
    if site != "hq" and r.raw("site2") is not None and site_of(r.raw("site2")) == "hq":
        site = "hq"
    if site == "other":
        s.skipped_offsite += 1
        return None
    review = []
    if site == "review":
        review.append(f"ไม่แน่ใจว่าอยู่สำนักงานใหญ่ ({text(site_raw) or 'ว่าง'})")
    item_key = key or f"{spec.name}!{r.n}"
    if key is None:
        review.append("ไม่มี Serial — รวมซ้ำไม่ได้")
    item = Item(
        key=item_key,
        name=_name(f, type_code),
        type_code=type_code,
        is_asset=spec.is_asset,
        lifecycle=lifecycle,
        site=site,
        fields=f,
        extra={**extra, "source": [{"sheet": spec.name, "row": r.n}]},
        installed_in=r.read("installed_in", text),
        review=review,
        store=store,
    )
    if item.installed_in:
        item.extra["installed_in"] = item.installed_in
    if spec.not_asset_reason:
        _note(item, spec.not_asset_reason)
    return item


def _note(item: Item, reason: str) -> None:
    """Why an item isn't a company asset goes in its notes."""
    line = f"ไม่เป็นทรัพย์สิน: {reason}"
    notes = item.fields.get("notes")
    item.fields["notes"] = f"{notes} · {line}" if notes else line


def _merge(into: Item, new: Item, plan: Plan) -> None:
    kept_from = into.extra["source"][0]["sheet"]
    other_from = new.extra["source"][0]["sheet"]
    for k, v in new.fields.items():
        if k == "asset_code" and into.fields.get(k) not in (None, v):
            # codes are kept as written, never rewritten (user, 2026-11-11): the other one is set aside
            into.extra.setdefault("other_asset_codes", []).append(v)
            continue
        if k not in into.fields:
            into.fields[k] = v
        elif into.fields[k] != v and str(into.fields[k]).casefold() != str(v).casefold():
            plan.conflicts.append(Conflict(into.key, k, str(into.fields[k]), str(v), kept_from, other_from))
    for k, v in new.extra.items():
        if k == "source":
            into.extra["source"] += v
        else:
            into.extra.setdefault(k, v)
    if not new.is_asset and into.is_asset:
        into.is_asset = False
    if into.site == "review" and new.site == "hq":
        into.site = "hq"
        into.review = [x for x in into.review if not x.startswith("ไม่แน่ใจ")]
    into.name = _name(into.fields, into.type_code)


def build_plan(sheets: dict[str, Rows]) -> Plan:
    plan = Plan(items=[], summary={}, issues=[], conflicts=[])
    by_name = {norm(k): v for k, v in sheets.items()}
    index: dict[str, Item] = {}
    for spec in SHEETS:
        rows = by_name.get(norm(spec.name))
        if rows is None:
            continue
        plan.summary[spec.name] = SheetSummary()
        for b in find_blocks(rows):
            _detect_code_column(rows, b)
            for n, row in enumerate(rows[b.header_row + 1 :], start=b.header_row + 2):
                row_issues: list[Issue] = []
                item = _row_item(spec, _Row(spec.name, n, row, b, row_issues), plan)
                for i in row_issues:
                    i.key = i.key or (item.key if item else None)
                plan.issues += row_issues
                plan.summary[spec.name].errors += sum(1 for i in row_issues if i.level == "error")
                if item is None:
                    continue
                if item.key in index:
                    _merge(index[item.key], item, plan)
                    plan.summary[spec.name].merged += 1
                    continue
                index[item.key] = item
                plan.items.append(item)
                plan.summary[spec.name].create += 1
                if item.review:
                    plan.summary[spec.name].review += 1
    _unique_codes(plan)
    _apply_leases(by_name.get(LEASE_SHEET), index)
    _apply_floors(by_name, index)
    _attach_cards(plan, index)
    return plan


def _unique_codes(plan: Plan) -> None:
    """An asset code belongs to one asset. Rows sharing one (a batch of cameras, cards bought on one
    invoice) keep it in `extra` so nothing typed in the register is lost."""
    seen: set[str] = set()
    for item in plan.items:
        code = item.fields.get("asset_code")
        if code is None:
            continue
        if code in seen:
            item.extra["shared_asset_code"] = item.fields.pop("asset_code")
        else:
            seen.add(code)


def _apply_leases(rows: Rows | None, index: dict[str, Item]) -> None:
    """Printer(FUJIFILM): copiers on a lease — matched to AllPrinter by serial."""
    if not rows:
        return
    for b in find_blocks(rows):
        for n, row in enumerate(rows[b.header_row + 1 :], start=b.header_row + 2):
            r = _Row("Printer(FUJIFILM)", n, row, b, [])
            item = index.get(r.read("serial", serial) or "")
            if item is None:
                continue
            item.is_asset = False
            _note(item, "เช่า (FUJIFILM)")
            for t in ("lease_contract", "lease_start", "lease_months"):
                v = r.read(t, text)
                if v is not None:
                    item.extra[t] = v


def _apply_floors(by_name: dict[str, Rows], index: dict[str, Item]) -> None:
    """II / III / IV Floor are seat maps: any serial seen there sets the item's starting floor."""
    for name, rows in by_name.items():
        m = FLOOR_SHEET.match(name)
        if not m:
            continue
        level = ROMAN[m[1]]
        for row in rows:
            for v in row:
                item = index.get(serial(v) or "")
                if item is not None:
                    item.floor_level = level


def _attach_cards(plan: Plan, index: dict[str, Item]) -> None:
    """VGA cards name the machine they sit in; when that is a known serial they follow its site."""
    for item in plan.items:
        if item.installed_in is None:
            continue
        host = index.get(serial(item.installed_in) or "")
        if host is not None and host is not item:
            item.site = host.site
            item.review = [x for x in item.review if not x.startswith("ไม่แน่ใจ")]
        else:
            item.followups.append(f"เลือกเครื่องแม่เอง — ในไฟล์เขียนว่า '{item.installed_in}'")
