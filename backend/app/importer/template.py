"""FM-IT-01-01 starter workbooks for the import page.

`workbook(demo=True)` is a small register that walks every path the importer can take — create, review,
branch, waiting-to-buy, merge + conflict, a bad date, a store item, a leased copier, a seat map and a GPU —
with a "ผลที่คาดไว้" column the importer ignores, so people can upload it and see each outcome explained.
Demo serials start with DEMO_PREFIX and the commit refuses them: the demo is for the dry-run only.
`workbook(demo=False)` is the same layout with headers only, ready to fill in.
"""

import io
from datetime import datetime
from typing import Any

import openpyxl  # type: ignore[import-untyped]
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side  # type: ignore[import-untyped]
from openpyxl.utils import get_column_letter  # type: ignore[import-untyped]

from app.config import get_settings
from app.importer.plan import SHEETS as _ORDER

DEMO_PREFIX = "DEMO-"
EXPECT = "ผลที่คาดไว้ (ตัวอย่าง — ระบบไม่อ่านคอลัมน์นี้)"

BLUE, INK, MUTED, LINE = "0A5598", "0E1724", "4A586B", "DDE3EB"
HEAD_FILL = PatternFill("solid", fgColor=BLUE)
SOFT_FILL = PatternFill("solid", fgColor="E4F0FA")
EXPECT_FILL = PatternFill("solid", fgColor="FFF7E0")
THIN = Side(style="thin", color=LINE)
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
FONT = "Tahoma"  # ships with Windows and renders Thai in every Excel


def d(y: int, m: int, day: int) -> datetime:
    return datetime(y, m, day)


# sheet → (what it is, headers, demo rows). Header spellings are ones app.importer.plan.HEADERS knows.
SHEETS: list[tuple[str, str, list[str], list[list[Any]]]] = [
    (
        "PC",
        "คอมพิวเตอร์และโน้ตบุ๊ก — Service Tag / SN ใช้เป็นทั้ง Serial และ Service Tag",
        [
            "No.",
            "PC Name",
            "Devices Type",
            "Brand",
            "Model",
            "Service Tag. / SN",
            "CPU",
            "User",
            "Mail",
            "Location",
            "Status",
            "ID ทรัพย์สิน",
            "อ้างอิงใบกำกับภาษี",
            "วันที่ใบกำกับภาษี",
            "Warranty Expire",
            "ราคา",
            "IP Address",
            "AnyDesk",
            "หมายเหตุ",
        ],
        [
            [
                1,
                "HQ-ACC-01",
                "PC",
                "Dell",
                "OptiPlex 7010",
                "DEMO-PC001",
                "Core i5-13500",
                "สมชาย ใจดี",
                "somchai@example.com",
                "Head Office",
                "Active",
                "IT2025-01-0001",
                "INV-2568-0042",
                d(2025, 1, 15),
                d(2028, 1, 15),
                28500,
                "10.10.1.21",
                "123 456 789",
                "เครื่องฝ่ายบัญชี",
                "จะสร้าง — ข้อมูลครบ (และถูกรวมกับแถวในชีต PC Asset)",
            ],
            [
                2,
                "HQ-HR-02",
                "Notebook",
                "Lenovo",
                "ThinkPad E14 Gen 5",
                "DEMO-NB002",
                "Core i7-1355U",
                "สุดา มีสุข",
                "suda@example.com",
                "Head Office",
                "Instock",
                "IT2025-02-0002",
                "INV-2568-0077",
                "03/02/2568",
                "03/02/2571",
                "32,900",
                None,
                None,
                None,
                "จะสร้าง เป็น 'สำรอง' (Instock) — วันที่แบบ พ.ศ. และราคามีจุลภาคอ่านได้",
            ],
            [
                3,
                "RY-PRD-01",
                "PC",
                "HP",
                "ProDesk 400 G9",
                "DEMO-PC003",
                None,
                "วิชัย",
                None,
                "สาขาระยอง",
                "Active",
                None,
                None,
                None,
                None,
                21000,
                None,
                None,
                None,
                "ข้าม (สาขา) — นำเข้าเฉพาะสำนักงานใหญ่",
            ],
            [
                4,
                None,
                "PC",
                "Dell",
                "OptiPlex 7020",
                "DEMO-PC004",
                None,
                None,
                None,
                "Head Office",
                "Wait for buy",
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                "รอใบเสนอราคา",
                "ข้าม (รอซื้อ) — สถานะ Wait for buy ยังไม่ใช่ของจริง",
            ],
            [
                5,
                "HQ-MKT-05",
                "PC",
                "Acer",
                "Veriton X",
                None,
                None,
                "นภา",
                None,
                "Head Office",
                "Active",
                None,
                None,
                None,
                None,
                18900,
                None,
                None,
                None,
                "ต้องตรวจ — ไม่มี Serial จึงรวมกับแถวอื่นไม่ได้ ติ๊กเลือกถ้าจะนำเข้า",
            ],
            [
                6,
                "HQ-IT-06",
                "Notebook",
                "Asus",
                "ExpertBook B1",
                "DEMO-NB006",
                None,
                "ธนา",
                None,
                None,
                "Active",
                None,
                None,
                None,
                None,
                25500,
                None,
                None,
                None,
                "ต้องตรวจ — ช่อง Location ว่าง ระบบไม่เดาว่าอยู่สำนักงานใหญ่",
            ],
            [
                7,
                "HQ-ENG-07",
                "PC",
                "Dell",
                "Precision 3660",
                "DEMO-PC007",
                "Xeon W-1350",
                "ปกรณ์",
                None,
                "Head Office",
                "Active",
                None,
                None,
                None,
                "31/13/2027",
                65000,
                None,
                None,
                None,
                "จะสร้าง + ผิดพลาด 1 — วันที่ 31/13/2027 อ่านไม่ได้ ช่องนั้นจะว่าง (ดูใน 'ปัญหาในไฟล์')",
            ],
        ],
    ),
    (
        "PC Asset",
        "ทะเบียนเดิมของคอมพิวเตอร์ — Serial ซ้ำกับชีต PC จะถูกรวมเป็นรายการเดียว",
        ["No.", "PC Name", "Devices Type", "Brand", "Model", "Service Tag. / SN", "Location", "Fix Asset"],
        [
            [
                1,
                "HQ-ACC-01-OLD",
                "PC",
                "Dell",
                "OptiPlex 7010",
                "DEMO-PC001",
                "Head Office",
                "IT2025-01-0001",
                "รวมซ้ำ — Serial เดียวกับ PC แถว 1 · ชื่อเครื่องต่างกัน ระบบใช้ค่าจากชีต PC (ดู 'ค่าที่ขัดกัน')",
            ],
        ],
    ),
    (
        "Monitor",
        "จอภาพ — ไม่มีคอลัมน์ประเภทก็ได้ ชีตนี้เป็นจอเสมอ",
        ["No.", "Brand", "Model", "Serial Number", "User", "Location", "Status", "ราคา", "Warranty Expire"],
        [
            [
                1,
                "Dell",
                "P2422H",
                "DEMO-MN001",
                "สมชาย ใจดี",
                "Head Office",
                "Active",
                6290,
                d(2027, 1, 15),
                "จะสร้าง — จอภาพ",
            ],
            [
                2,
                "LG",
                "24MP400",
                "DEMO-MN002",
                None,
                "Stock IT",
                "Standby",
                3990,
                None,
                "จะสร้าง เป็น 'สำรอง' — Stock IT นับเป็นสำนักงานใหญ่",
            ],
        ],
    ),
    (
        "AllPrinter",
        "เครื่องพิมพ์ทุกเครื่อง — เครื่องเช่าให้ใส่ Serial ซ้ำในชีต Printer(FUJIFILM)",
        ["No.", "Brand", "Model", "Serial Number", "Location", "IP Address", "Status"],
        [
            [
                1,
                "FUJIFILM",
                "Apeos C3060",
                "DEMO-PR001",
                "Head Office",
                "10.10.1.50",
                "Active",
                "จะสร้าง — เป็นเครื่องเช่า (ไม่ใช่ทรัพย์สิน) เพราะมีในชีต Printer(FUJIFILM)",
            ],
            [
                2,
                "HP",
                "LaserJet Pro M404dn",
                "DEMO-PR002",
                "Head Office",
                "10.10.1.51",
                "Active",
                "จะสร้าง — เครื่องพิมพ์ของบริษัท",
            ],
        ],
    ),
    (
        "Printer(FUJIFILM)",
        "สัญญาเช่าเครื่องถ่ายเอกสาร — จับคู่กับ AllPrinter ด้วย Serial",
        ["No.", "Serial Number", "เลขที่สัญญาเช่า", "วันที่เริ่มต้นสัญญาเช่า", "ระยะเวลาเช่า (เดือน)"],
        [
            [
                1,
                "DEMO-PR001",
                "FF-HQ-2025-001",
                "01/03/2568",
                36,
                "ไม่สร้างรายการใหม่ — เติมข้อมูลสัญญาเช่าให้ DEMO-PR001",
            ],
        ],
    ),
    (
        "UPS",
        "UPS — ช่อง User ของชีตนี้คือที่ตั้ง/แผนก ไม่ใช่ชื่อคน",
        ["No.", "Brand", "Model", "Serial Number", "User", "Capacity", "Status"],
        [
            [
                1,
                "APC",
                "Smart-UPS 1500",
                "DEMO-UPS01",
                "IT",
                "1500VA",
                "Active",
                "จะสร้าง — User = IT นับเป็นสำนักงานใหญ่",
            ],
        ],
    ),
    (
        "Devices",
        "อุปกรณ์อื่น ๆ — ใส่ประเภทใน Devices Type ถ้าไม่ใช่อุปกรณ์ IT จะเข้าห้อง Store",
        ["No.", "Devices Type", "Brand", "Model", "Serial Number", "Location", "Status", "ราคา", "หมายเหตุ"],
        [
            [
                1,
                "Switch",
                "Cisco",
                "CBS350-24P",
                "DEMO-SW001",
                "Head Office",
                "Active",
                24500,
                "ตู้ Rack ชั้น 2",
                "จะสร้าง — Switch",
            ],
            [
                2,
                "Access Point",
                "Ubiquiti",
                "U6-Pro",
                "DEMO-AP001",
                "Head Office",
                "Active",
                6500,
                None,
                "จะสร้าง — Access Point",
            ],
            [
                3,
                "Lens",
                "Canon",
                "EF 50mm f/1.8",
                "DEMO-LN001",
                "Head Office",
                "Active",
                "รอใบเสนอราคา",
                None,
                "จะสร้าง เป็น 'อื่น ๆ' อยู่ห้อง Store — ราคาที่เป็นข้อความเก็บเป็นหมายเหตุ",
            ],
        ],
    ),
    (
        "VGA Card",
        "การ์ดจอ — ใส่ Serial ของเครื่องที่ติดตั้งไว้ใน 'ติดตั้งที่เครื่อง'",
        ["No.", "Brand", "Model", "Serial Number", "ติดตั้งที่เครื่อง", "ราคา"],
        [
            [
                1,
                "NVIDIA",
                "RTX A2000 12GB",
                "DEMO-GPU01",
                "DEMO-PC007",
                24900,
                "จะสร้าง — ผูกกับเครื่อง DEMO-PC007 ที่อยู่ในไฟล์เดียวกัน",
            ],
            [
                2,
                "NVIDIA",
                "GTX 1650",
                "DEMO-GPU02",
                "เครื่องเก่าห้อง Server",
                5900,
                "จะสร้าง + ต้องทำต่อ — หาเครื่องแม่ไม่เจอ ต้องเลือกเองหลังนำเข้า",
            ],
        ],
    ),
]
# seat map: any serial written on "II Floor" sets the device's starting floor to 2
FLOOR: tuple[str, list[list[Any]]] = (
    "II Floor",
    [
        ["ผังที่นั่งชั้น 2 — ใส่ Serial ลงช่องที่นั่ง ระบบตั้งชั้นเริ่มต้นให้"],
        [],
        ["โต๊ะ A1", "DEMO-PC001", None, "โต๊ะ A2", "DEMO-NB002"],
        ["โต๊ะ B1", "DEMO-MN001"],
    ],
)

DEMO_ONLY = 4  # the first GUIDE rows are about the demo itself
GUIDE: list[tuple[str, str]] = [
    ("ไฟล์นี้คืออะไร", "ทะเบียน FM-IT-01-01 ตัวอย่าง ใช้ลองอัปโหลดในหน้า 'นำเข้าข้อมูล' เพื่อดูว่าระบบตรวจไฟล์อย่างไร"),
    ("ลองอย่างไร", "อัปโหลดไฟล์นี้ทั้งไฟล์ได้เลย ระบบจะแสดงผลตรวจ (dry-run) โดยยังไม่บันทึกอะไร"),
    ("นำเข้าจริงได้ไหม", "ไม่ได้ — Serial ที่ขึ้นต้นด้วย DEMO- เป็นข้อมูลสาธิต ระบบจะไม่ให้กดยืนยันนำเข้า"),
    ("คอลัมน์สีเหลือง", "'ผลที่คาดไว้' อธิบายว่าแต่ละแถวจะออกมาเป็นผลแบบไหน ระบบไม่อ่านคอลัมน์นี้"),
    ("ใช้เป็นแม่แบบ", "ลบแถวตัวอย่างแล้วใส่ข้อมูลจริงได้ หรือดาวน์โหลด 'แม่แบบเปล่า' จากหน้านำเข้าข้อมูล"),
    ("หัวตาราง", "ต้องอยู่ใน 6 แถวแรกของชีต ลำดับคอลัมน์สลับได้ ชื่อหัวคอลัมน์ต้องตรงตามตัวอย่าง (ตัวพิมพ์เล็ก/ใหญ่ไม่สำคัญ)"),
    ("Serial", "ใช้รวมแถวซ้ำข้ามชีต และกันการนำเข้าซ้ำ — รายการที่มี Serial นี้ในระบบแล้วจะไม่ถูกเขียนทับ"),
    ("Location", "นำเข้าเฉพาะ Head Office / สำนักงานใหญ่ / Stock IT / IT — ชื่อสาขาจะถูกข้าม ช่องว่างต้องตรวจ"),
    ("Status", "Active = ใช้งาน · Instock / Standby = สำรอง · Sell = จำหน่ายแล้ว · Wait for buy = ข้าม"),
    ("วันที่", "พิมพ์เป็นวันที่ของ Excel หรือ วว/ดด/ปปปป (ค.ศ. หรือ พ.ศ. ก็ได้)"),
    ("ราคา", "ตัวเลข มีจุลภาคหรือ ฿ ได้ ถ้าเป็นข้อความจะเก็บไว้เป็นหมายเหตุ"),
    (
        "ลำดับความสำคัญของชีต",
        "ถ้า Serial เดียวกันมีหลายชีตและค่าไม่ตรงกัน ใช้ค่าจากชีตที่มาก่อน: " + " › ".join(s.name for s in _ORDER),
    ),
]


def _width(ws: Any, widths: dict[int, float]) -> None:
    for col, w in widths.items():
        ws.column_dimensions[get_column_letter(col)].width = min(max(w, 8), 60)


def _guide(wb: Any, demo: bool) -> None:
    ws = wb.active
    ws.title = "อ่านก่อน"
    ws.sheet_view.showGridLines = False
    ws["A1"] = "FM-IT-01-01 · " + ("ไฟล์ตัวอย่างสำหรับทดลองนำเข้า" if demo else "แม่แบบทะเบียนอุปกรณ์ IT")
    ws["A1"].font = Font(name=FONT, size=16, bold=True, color=BLUE)
    ws["A2"] = f"{get_settings().app_name} — หน้า 'นำเข้าข้อมูล' · ชีตนี้ระบบไม่อ่าน"
    ws["A2"].font = Font(name=FONT, size=10, color=MUTED)
    rows = GUIDE if demo else GUIDE[DEMO_ONLY:]
    for n, (k, v) in enumerate(rows, start=4):
        ws.cell(n, 1, k).font = Font(name=FONT, size=11, bold=True, color=INK)
        c = ws.cell(n, 2, v)
        c.font = Font(name=FONT, size=11, color=INK)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(n, 1).alignment = Alignment(vertical="top")
        for col in (1, 2):
            ws.cell(n, col).border = Border(bottom=THIN)
    n = len(rows) + 5
    ws.cell(n, 1, "ชีตในไฟล์").font = Font(name=FONT, size=12, bold=True, color=BLUE)
    for i, (name, what, _, _) in enumerate(SHEETS, start=n + 1):
        ws.cell(i, 1, name).font = Font(name=FONT, size=11, bold=True)
        ws.cell(i, 2, what).font = Font(name=FONT, size=11)
    ws.cell(n + len(SHEETS) + 1, 1, FLOOR[0]).font = Font(name=FONT, size=11, bold=True)
    seats = ws.cell(n + len(SHEETS) + 1, 2, "ผังที่นั่ง I–V Floor — Serial ในชีตนี้ตั้งชั้นเริ่มต้นให้")
    seats.font = Font(name=FONT, size=11)
    ws.column_dimensions["A"].width = 24
    ws.column_dimensions["B"].width = 110


def _sheet(wb: Any, name: str, what: str, headers: list[str], rows: list[list[Any]], demo: bool) -> None:
    ws = wb.create_sheet(name)
    ws["A1"] = what  # the row above the header: the importer reads it as the block title, harmlessly
    ws["A1"].font = Font(name=FONT, size=10, italic=True, color=MUTED)
    cols = headers + ([EXPECT] if demo else [])
    widths: dict[int, float] = {}
    for c, head in enumerate(cols, start=1):
        cell = ws.cell(2, c, head)
        is_expect = head == EXPECT
        cell.font = Font(name=FONT, size=10, bold=True, color=INK if is_expect else "FFFFFF")
        cell.fill = EXPECT_FILL if is_expect else HEAD_FILL
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        cell.border = BOX
        widths[c] = len(head) * 1.1 + 4
    ws.row_dimensions[2].height = 30
    for r, row in enumerate(rows if demo else [], start=3):
        for c, v in enumerate(row, start=1):
            cell = ws.cell(r, c, v)
            cell.font = Font(name=FONT, size=10, color=INK)
            cell.border = BOX
            if isinstance(v, datetime):
                cell.number_format = "dd/mm/yyyy"
            if c == len(cols):
                cell.fill = EXPECT_FILL
                cell.alignment = Alignment(wrap_text=True, vertical="top")
            elif r % 2 == 0:
                cell.fill = SOFT_FILL
            if v is not None:
                widths[c] = max(widths[c], len(str(v)) * 1.05 + 3)
    if demo:
        widths[len(cols)] = 56
    _width(ws, widths)
    ws.freeze_panes = "B3"
    ws.auto_filter.ref = f"A2:{get_column_letter(len(cols))}{max(2, 2 + (len(rows) if demo else 0))}"


def _floor(wb: Any) -> None:
    name, rows = FLOOR
    ws = wb.create_sheet(name)
    for r, row in enumerate(rows, start=1):
        for c, v in enumerate(row, start=1):
            cell = ws.cell(r, c, v)
            cell.font = Font(name=FONT, size=10, italic=r == 1, color=MUTED if r == 1 else INK)
            if r > 2 and v:
                cell.border = BOX
                cell.fill = SOFT_FILL if str(v).startswith("โต๊ะ") else PatternFill()
    for c in range(1, 6):
        ws.column_dimensions[get_column_letter(c)].width = 16


def workbook(demo: bool = True) -> bytes:
    wb = openpyxl.Workbook()
    _guide(wb, demo)
    for name, what, headers, rows in SHEETS:
        _sheet(wb, name, what, headers, rows, demo)
    if demo:
        _floor(wb)
    wb.properties.title = "FM-IT-01-01 " + ("(ตัวอย่าง)" if demo else "(แม่แบบ)")
    wb.properties.creator = get_settings().app_name
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def is_demo(keys: list[str]) -> bool:
    return any(k.upper().startswith(DEMO_PREFIX) for k in keys)
