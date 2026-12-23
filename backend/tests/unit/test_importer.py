"""FM-IT-01-01 reader (SPEC §16.20, DI.1). Synthetic workbooks only — never real company data in the repo."""

import io
from datetime import date, datetime
from decimal import Decimal
from typing import Any

import openpyxl
import pytest

from app.importer import build_plan, read_xlsx
from app.importer.values import BadValue, asset_code, price, serial, site_of, text, to_date

# --- values ------------------------------------------------------------------------------------------


def test_text_drops_excel_noise() -> None:
    assert text("  Head   Office ") == "Head Office"
    for junk in (None, "", " ", "-", "#N/A", "#VALUE!", "#REF!"):
        assert text(junk) is None


def test_serial_keeps_leading_zeros_and_drops_float_tails() -> None:
    assert serial("00265142266") == "00265142266"
    assert serial(1124076254.0) == "1124076254"
    assert serial(" j4nn1b3 ") == "J4NN1B3"
    for junk in (None, "#N/A", "-", "0", 0):
        assert serial(junk) is None


def test_dates_buddhist_era_and_text() -> None:
    assert to_date(datetime(2565, 12, 19)) == date(2022, 12, 19)  # stored as พ.ศ.
    assert to_date(datetime(2024, 7, 24)) == date(2024, 7, 24)
    assert to_date("19/12/2565") == date(2022, 12, 19)
    assert to_date("25/01/2024") == date(2024, 1, 25)
    assert to_date("01/27/26") == date(2026, 1, 27)  # month first when the day can't be a month
    assert to_date(None) is None and to_date("-") is None
    with pytest.raises(BadValue):
        to_date("6 มิ.ย.66-5 มิ.ย.67")


def test_price_and_asset_code() -> None:
    assert price("฿25,500.00") == Decimal("25500.00")
    assert price(19320) == Decimal("19320")
    assert price("-") is None
    assert price("30,000++") == Decimal("30000")  # "more than" marks: keep the number
    with pytest.raises(BadValue):
        price("ราคาไม่ทราบ")
    assert asset_code(" it2201-02-0002 ") == "IT2201-02-0002"
    assert asset_code("EQ2008-06-0001") == "EQ2008-06-0001"
    assert asset_code("IT2303-") is None


def test_head_office_filter() -> None:
    for hq in (
        "Head Office",
        "head office/Server Room .2",
        "สำนักงานใหญ่ (Project Planning)",
        "IT  สนง.ใหญ่",
        "Stock IT",
    ):
        assert site_of(hq) == "hq", hq
    for other in ("ธนารักษ์", "Regional Office", "Office ลาดพร้าว", "ITALY"):
        assert site_of(other) == "other", other
    assert site_of(None) == "review"
    assert site_of("สำนักงานใหม่") == "other"  # a separate site, done later (SPEC §16.19 q8, 2026-11-11)


# --- the whole workbook ---------------------------------------------------------------------------------

PC_HEAD = [
    "No.",
    "Band",
    "Model",
    "Service Tag. / SN",
    "CPU",
    "Warranty Expire",
    "Pc Name",
    "ราคา",
    "Devices Type",
    "ผู้ถือครอง ณ ปัจจุบัน",
    "location",
    "Status",
    "AnyDesk",
    "FIX ASSET",
    "อ้างอิงใบกำกับภาษี",
    "วันที่ใบกำกับภาษี",
]


def pc_row(no: Any, tag: Any, **kw: Any) -> list[Any]:
    v = {
        "Band": "Dell",
        "Model": "Latitude 3520",
        "CPU": "I7",
        "Pc Name": "PC-01",
        "Devices Type": "Notebook",
        "ผู้ถือครอง ณ ปัจจุบัน": "สมชาย",
        "location": "Head Office",
        "Status": "Active",
        **kw,
    }
    return [no if h == "No." else tag if h == "Service Tag. / SN" else v.get(h) for h in PC_HEAD]


def book() -> dict[str, list[tuple[Any, ...]]]:
    sheets: dict[str, list[list[Any]]] = {
        "USER Matrix": [
            [None] * 3,
            ["รายละเอียดข้อมูล"],
            [*PC_HEAD[:10], "Mail", *PC_HEAD[10:]],
        ],
        "PC": [[None, None, None], PC_HEAD],
        "PC Asset": [[None], PC_HEAD],
        "Monitor": [
            [],
            [
                "No",
                "8",
                "Brand",
                "Model",
                "Serial Number",
                "Service Tag.",
                "Warranty Expire",
                "Location",
                "Monitor Type",
                "User",
                "RECEIVE DATE",
                "yymm",
                "PRICE",
            ],
        ],
        "AllPrinter": [
            [
                None,
                None,
                None,
                "No",
                "Room",
                "ID",
                "Brand",
                "Model",
                "Serial Number",
                "Location",
                "สถานี",
                "เลขที่ใบกำกับ",
                "YYMM",
                "วันที่รับของ",
                "IPv4",
            ]
        ],
        "Printer(FUJIFILM)": [
            ["รายละเอียด"],
            [
                "ลำดับ",
                "รุ่น",
                "หมายเลขเครื่อง",
                "IP ADDRESS",
                "เลขที่สัญญาเช่า",
                "วันที่เริ่มต้นสัญญาเช่า",
                "ระยะเวลาเช่า (เดือน)",
                None,
                "ลำดับ",
                "รุ่น",
                "หมายเลขเครื่อง",
                "IP ADDRESS",
                "เลขที่สัญญาเช่า",
                "วันที่เริ่มต้นสัญญาเช่า",
                "ระยะเวลาเช่า (เดือน)",
            ],
        ],
        "Devices": [
            [None, "Accessory", None, None, None, None, None, None, None, None, "Storage"],
            [
                None,
                "No",
                "ID",
                "NAME",
                "MODEL",
                "Type",
                "SERIAL NUMBER",
                "PRICE",
                "WHERE HOUSE/FLOOR",
                None,
                "NO",
                "NAME",
                "MODEL",
                "SERAIL NUMBER ",
                "Price",
                "WHERE HOUSE/FLOOR",
            ],
        ],
        "Devices (คุมนอก)": [
            [None, "Accessory"],
            [
                None,
                "No",
                "NAME",
                "MODEL",
                "Type",
                "SERIAL NUMBER",
                "DESCRIPTION",
                "PRICE",
                "WHERE HOUSE/FLOOR",
            ],
        ],
        "II FLoor": [[], [None, None, "J4NN1B3", "ห้อง EN"]],
        "Software": [["ไม่นำเข้า"], ["license", "KEY-SECRET-123"]],
    }
    um = sheets["USER Matrix"]
    # the same notebook in all three PC sheets: USER Matrix wins, the clash is reported
    um.append(
        [
            1,
            "Dell",
            "Latitude 3520",
            "J4NN1B3",
            "I7",
            datetime(2024, 7, 24),
            "CON-01",
            25500,
            "Notebook",
            "ชนชล",
            "chon@example.local",
            "Head Office",
            "Active",
            "1907592637",
            "IT2201-02-0002",
            "02-P-1",
            datetime(2565, 1, 20),
        ]
    )
    um.append(
        [2, "HP", "ProBook", "BRANCH1", None, None, None, None, "Notebook", "x", None, "ภูเก็ต", "Active"]
    )
    um.append([3, "HP", "EliteDesk", "NOSITE1", None, None, None, None, "PC", "y", None, None, None])
    um.append([4, "HP", "EliteDesk", "SOLD1", None, None, None, None, "PC", "z", None, "Head Office", "Sell"])
    um.append(
        [
            5,
            "HP",
            "EliteDesk",
            "WAIT1",
            None,
            None,
            None,
            None,
            "PC",
            "z",
            None,
            "Head Office",
            "Wait for Buy",
        ]
    )
    sheets["PC"].append(pc_row(1, "j4nn1b3", **{"Pc Name": "OLD-NAME", "ราคา": "฿26,000"}))
    sheets["PC"].append(
        pc_row(None, "15KZ6V3", **{"Devices Type": "Mini PC", "Status": "InStock"})
    )  # no "No."
    sheets["PC Asset"].append(pc_row(1, "J4NN1B3"))
    sheets["Monitor"].append(
        [
            1,
            "IT0912-06-0001",
            "HP",
            "LV1911",
            "6CM4121CW9",
            None,
            None,
            "Head Office",
            "PC Monitor",
            "สมชาย",
            "26/12/2552",
            "0912",
            "#N/A",
        ]
    )
    sheets["AllPrinter"].append(
        [
            None,
            None,
            None,
            1,
            "F3 PP",
            "EQ2111-99-0008",
            "Fujifilm",
            "Apeos C3070",
            102970,
            None,
            "สำนักงานใหญ่ (วางแผน)",
            None,
            "2111",
            datetime(2021, 11, 18),
            "192.168.2.253",
        ]
    )
    sheets["Printer(FUJIFILM)"].append(
        [
            1,
            "DC5C3374S-W",
            "518050",
            None,
            None,
            None,
            None,
            None,
            1,
            "F1C3070",
            102970,
            "192.168.2.253",
            "LEASE-77",
            "12 ก.ค.66",
            36,
        ]
    )
    sheets["Devices"].append(
        [
            None,
            1,
            "IT2210-99-0001",
            "JABRA",
            "SPEAKER 510",
            "Speakerphone",
            "00265142266",
            "1,990",
            "Head Office/Meeting FL.2",
            None,
            1,
            "WD",
            "WDBYVG0020",
            "WX62D42N85P0",
            1990,
            "สำนักงานใหญ่",
        ]
    )
    sheets["Devices"].append(
        [
            None,
            2,
            None,
            "ACME",
            "Lens 50mm",
            "Lens",
            "LENS1",
            "With Camera S/N : 318055000838",
            "Head Office",
            None,
        ]
    )
    sheets["VGA Card"] = [
        ("No", "Room", "Brand", "Model", "Serial Number", "หมายเลขใบกำกับภาษี/ใบรับ", "ติดตั้งที่เครื่อง"),
        (1, "IT2212-98-0003", "NVIDIA", "T400 4GB", "1422122023479", "IN221219", "Dell EMC PowerEdge T15"),
        (2, "IT2212-98-0003", "NVIDIA", "T400 4GB", "1422122023881", "IN221219", "Dell EMC PowerEdge T15"),
    ]
    sheets["Devices (คุมนอก)"].append(
        [None, 1, "logitech M171", "M171", "Mouse", "2625APK5W429", "EN", None, "สำนักงานใหญ่"]
    )
    sheets["Devices (คุมนอก)"].append(
        [None, 2, "LifeSmart", "LS136", "Remote", "136445A0QN", None, 2790, "สำนักงานใหม่"]
    )
    return {k: [tuple(r) for r in v] for k, v in sheets.items()}


def test_plan_merges_pc_sheets_by_serial_with_priority() -> None:
    plan = build_plan(book())
    nb = plan.item("J4NN1B3")
    assert nb.type_code == "laptop"
    assert nb.fields["hostname"] == "CON-01"  # USER Matrix beats PC
    assert nb.fields["asset_code"] == "IT2201-02-0002"
    assert nb.fields["purchase_price"] == Decimal("25500")
    assert nb.fields["purchase_date"] == date(2022, 1, 20)  # พ.ศ. 2565
    assert nb.fields["invoice_no"] == "02-P-1"  # its own column now, not extra (user, 2026-11-12)
    assert nb.fields["invoice_date"] == date(2022, 1, 20)
    assert "invoice_no" not in nb.extra
    assert nb.fields["warranty_end"] == date(2024, 7, 24)
    assert nb.fields["custodian"] == "ชนชล"
    assert nb.extra["custodian_email"] == "chon@example.local"
    assert nb.extra["anydesk_id"] == "1907592637"
    assert nb.extra["cpu"] == "I7"
    assert [s["sheet"] for s in nb.extra["source"]] == ["USER Matrix", "PC", "PC Asset"]
    assert nb.floor_level == 2  # found on the "II FLoor" sheet
    clash = [c for c in plan.conflicts if c.key == "J4NN1B3"]
    assert {c.field for c in clash} >= {"hostname", "purchase_price"}
    assert all(c.kept_from == "USER Matrix" for c in clash)


def test_plan_filters_head_office_and_maps_status() -> None:
    plan = build_plan(book())
    keys = {i.key for i in plan.items}
    assert "BRANCH1" not in keys and plan.summary["USER Matrix"].skipped_offsite == 1
    assert plan.item("NOSITE1").site == "review"
    assert plan.item("SOLD1").lifecycle == "disposed"
    assert "WAIT1" not in keys and plan.summary["USER Matrix"].skipped == 1
    assert plan.item("15KZ6V3").lifecycle == "spare"
    assert plan.item("15KZ6V3").type_code == "pc"  # a row without "No." still counts


def test_plan_other_sheets() -> None:
    plan = build_plan(book())
    mon = plan.item("6CM4121CW9")
    assert (
        mon.type_code == "monitor" and mon.fields["asset_code"] == "IT0912-06-0001"
    )  # code column found by its values
    assert mon.extra["received_on"] == "2009-12-26"
    assert "purchase_price" not in mon.fields  # "#N/A"
    printer = plan.item("102970")
    assert printer.site == "hq"  # Location empty, station says สำนักงานใหญ่
    assert printer.fields["ip_address"] == "192.168.2.253"
    assert printer.is_asset is False and printer.extra["lease_contract"] == "LEASE-77"
    assert "เช่า" in printer.fields["notes"]  # the reason lives in notes (SPEC §16.5)
    # side-by-side blocks in "Devices"
    spk = plan.item("00265142266")
    assert (spk.type_code, spk.fields["purchase_price"]) == ("microphone", Decimal("1990"))
    disk = plan.item("WX62D42N85P0")
    assert disk.type_code == "storage_external" and disk.fields["vendor"] == "WD"
    lens = plan.item("LENS1")
    assert lens.type_code == "other"
    mouse = plan.item("2625APK5W429")
    assert (mouse.type_code, mouse.is_asset) == ("mouse", False)
    assert mouse.fields["notes"].startswith("EN") and "คุมนอก" in mouse.fields["notes"]
    assert "136445A0QN" not in {i.key for i in plan.items}  # "สำนักงานใหม่" is skipped like a branch
    assert plan.item("J4NN1B3").is_asset is True


def test_plan_ignores_sheets_out_of_scope_and_names_items() -> None:
    plan = build_plan(book())
    assert "Software" not in plan.summary
    assert not any("KEY-SECRET" in str(i.__dict__) for i in plan.items)
    assert plan.item("J4NN1B3").name == "CON-01"
    assert plan.item("6CM4121CW9").name == "HP LV1911"
    assert all(i.name for i in plan.items)


def test_read_xlsx_round_trip() -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Devices (คุมนอก)"
    for row in book()["Devices (คุมนอก)"]:
        ws.append(list(row))
    buf = io.BytesIO()
    wb.save(buf)
    sheets = read_xlsx(buf.getvalue())
    plan = build_plan(sheets)
    assert plan.item("2625APK5W429").fields["model"] == "M171"
    with pytest.raises(BadValue):
        read_xlsx(b"No.,Brand\n1,?????\n")  # not an xlsx (e.g. a CSV that lost its Thai)


def test_user_decisions_2026_11_11() -> None:
    """Decisions from the user after the first read of the real file."""
    plan = build_plan(book())
    # 1. asset codes are kept as written: the higher-priority sheet's code stays, the other is kept aside,
    #    and a code already used by another item is never copied onto a second asset (codes are unique)
    nb = plan.item("J4NN1B3")
    assert nb.fields["asset_code"] == "IT2201-02-0002"
    assert not any(c.field == "asset_code" for c in plan.conflicts)
    a, b = plan.item("1422122023479"), plan.item("1422122023881")
    assert a.fields["asset_code"] == "IT2212-98-0003"
    assert "asset_code" not in b.fields and b.extra["shared_asset_code"] == "IT2212-98-0003"
    # 2. things that aren't IT devices are still imported, as items kept in the store room
    lens = plan.item("LENS1")
    assert lens.store is True and lens.site == "hq"
    assert not any(i.key == "LENS1" and i.field == "type" for i in plan.issues)
    assert not plan.item("00265142266").store
    # 3. graphics cards are imported even when the host machine can't be matched; the person picks it later
    assert a.type_code == "gpu" and a.site == "hq"
    assert a.extra["installed_in"] == "Dell EMC PowerEdge T15"
    assert any("เครื่องแม่" in r for r in a.followups) and not a.review
    # 4. a price cell holding other text: no price, the text kept as a note, not an error
    assert "purchase_price" not in lens.fields
    assert lens.extra["price_note"] == "With Camera S/N : 318055000838"
    assert not any(i.key == "LENS1" and i.level == "error" for i in plan.issues)
