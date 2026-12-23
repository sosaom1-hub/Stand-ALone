"""q-audit-export-th: the Audit Log page's Thai wording, for its Excel export.

Mirrors MODULE_TH / ACTION_TH / FIELD_TH / VALUE_TH in frontend/src/pages/audit.ts; change both together.
"""

import json
import re
from datetime import date, datetime
from typing import Any

from app.services.pdf import thai_date
from app.services.reports import LIFECYCLE_TH

MODULE_TH = {
    "assets": "ทรัพย์สิน",
    "asset_placements": "ตำแหน่งอุปกรณ์",
    "rooms": "ห้อง",
    "fixtures": "วัตถุบนผัง",
    "floors": "ชั้น",
    "monitor_checks": "การตรวจ",
    "network_links": "สายเชื่อมต่อ",
    "employees": "พนักงาน",
    "departments": "หน่วยงาน",
    "form_docs": "แบบฟอร์ม IT",
    "users": "ผู้ใช้",
    "sites": "ไซต์งาน",
    "software": "Software",
    "licenses": "License",
    "ma_groups": "หน่วยงาน MA",
    "ma_rounds": "รอบ MA",
    "repair_records": "งานแจ้งซ่อม",
    "stocktakes": "ตรวจนับ",
    "people_cases": "พนักงานเข้า-ออก",
    "sr_rooms": "ห้อง Server",
    "sr_rounds": "MA ห้อง Server",
    "reports": "รายงาน",
    "integrations": "การเชื่อมต่อ",
    "notify_settings": "การแจ้งเตือน",
    "floor_plan_images": "ภาพแบบแปลน",
    "backups": "ฐานข้อมูล",
}
ACTION_TH = {
    "login": "เข้าระบบ",
    "logout": "ออกจากระบบ",
    "login_failed": "เข้าระบบไม่สำเร็จ",
    "sso_failed": "เข้าระบบด้วยบัญชีบริษัทไม่สำเร็จ",
    "password_changed": "เปลี่ยนรหัสผ่าน",
    "password_reset": "รีเซ็ตรหัสผ่าน",
    "report_export": "ส่งออกรายงาน",
    "labels_print": "พิมพ์ป้าย",
    "restore": "กู้คืน",
    "revert": "ย้อนกลับ",
    "members": "จัดอุปกรณ์ในหน่วยงาน",
    "alert_open": "เปิดการแจ้งเตือน",
}
ACTION_END = [
    (r"(^|_)(create|created|add|added|new)$", "สร้าง"),
    (r"(^|_)(update|updated|edit)$", "แก้ไข"),
    (r"(^|_)(delete|deleted|removed|remove)$", "ลบ"),
    (r"(^|_)(moved|move)$", "ย้าย"),
    (r"(^|_)(close|closed)$", "ปิด"),
    (r"(^|_)(reopen)$", "เปิดใหม่"),
    (r"(^|_)(issued|issue)$", "ออกเอกสาร"),
    (r"(^|_)(export)$", "ส่งออก"),
    (r"(^|_)(import|imported)$", "นำเข้า"),
]
FIELD_TH = {
    "position": "ตำแหน่ง",
    "phone": "เบอร์โทร",
    "email": "อีเมล",
    "mobile": "มือถือ",
    "mobile_company": "มือถือบริษัท",
    "name": "ชื่อ",
    "full_name": "ชื่อ-นามสกุล",
    "full_name_en": "ชื่อ (อังกฤษ)",
    "nickname": "ชื่อเล่น",
    "code": "รหัส",
    "emp_code": "รหัสพนักงาน",
    "status": "สถานะ",
    "notes": "หมายเหตุ",
    "department_id": "หน่วยงาน",
    "site_id": "ไซต์",
    "location": "ที่ตั้ง",
    "ext": "เบอร์ภายใน",
    "start_on": "วันเริ่มงาน",
    "end_on": "วันสุดท้าย",
    "kind": "ชนิด",
    "parent_id": "สังกัด",
    "operator_name": "ผู้ตรวจ",
    "opacity": "ความทึบ",
    "asset_code": "รหัสทรัพย์สิน",
    "serial_no": "S/N",
    "ip_address": "IP",
    "hostname": "ชื่อเครื่อง",
    "room_id": "ห้อง",
    "floor_id": "ชั้น",
    "is_active": "ใช้งาน",
    "display_order": "ลำดับ",
    "doc_no": "เลขที่เอกสาร",
    "person": "ผู้รับ",
    "username": "ชื่อผู้ใช้",
    "role": "สิทธิ์",
    "type_code": "ประเภท",
    "vendor": "ผู้ผลิต",
    "model": "รุ่น",
    "service_tag": "Service Tag",
    "mac_address": "MAC",
    "os_firmware": "OS/Firmware",
    "custodian": "ผู้ดูแล",
    "holder_employee_id": "ผู้ถือครอง",
    "holder": "ผู้ถือครอง (ข้อความ)",
    "purchase_date": "วันที่ซื้อ",
    "warranty_end": "ประกันหมด",
    "purchase_price": "ราคาซื้อ",
    "invoice_no": "เลขที่ใบแจ้งหนี้",
    "invoice_date": "วันที่ใบแจ้งหนี้",
    "lifecycle": "สถานะการใช้งาน",
    "is_asset": "เป็นทรัพย์สิน",
    "extra": "ข้อมูลเพิ่มเติม",
    "delete_reason": "เหตุผลที่ลบ",
    "deleted_at": "ลบเมื่อ",
    "province_code": "จังหวัด",
    "address": "ที่อยู่",
    "lat": "ละติจูด",
    "lon": "ลองจิจูด",
    "contact_name": "ผู้ติดต่อ",
    "contact_phone": "เบอร์ผู้ติดต่อ",
    "opened_on": "วันเปิด",
    "closed_on": "วันปิด",
    "close_reason": "เหตุผลที่ปิด",
    "sort": "ลำดับ",
    "employee_id": "พนักงาน",
    "software_id": "Software",
    "product": "ผลิตภัณฑ์",
    "edition": "รุ่น (Edition)",
    "per": "นับสิทธิ์",
    "seats": "จำนวนสิทธิ์",
    "key_hint": "Key (ท้าย)",
    "starts_on": "เริ่ม",
    "ends_on": "หมดอายุ",
    "auto_renew": "ต่ออายุอัตโนมัติ",
    "cost": "ราคา",
    "currency": "สกุลเงิน",
    "po_no": "เลขที่ PO",
    "supplier": "ผู้ขาย",
    "active": "ใช้งาน",
    "publisher": "ผู้พัฒนา",
    "category": "หมวด",
    "commercial_use": "ใช้เชิงพาณิชย์",
    "terms_url": "ลิงก์เงื่อนไข",
    "approved_by": "ผู้อนุมัติ",
    "approved_on": "วันอนุมัติ",
    "approval_note": "หมายเหตุการอนุมัติ",
    "user_id": "ผู้ใช้",
}
VALUE_TH: dict[str, dict[str, str]] = {
    "lifecycle": LIFECYCLE_TH,
    "sites.kind": {
        "hq": "สำนักงานใหญ่",
        "construction": "ไซต์ก่อสร้าง",
        "branch": "สำนักงานสาขา",
        "warehouse": "โกดัง",
        "other": "อื่น ๆ",
    },
    "sites.status": {"active": "เปิดอยู่", "closed": "จบแล้ว"},
    "employees.status": {"joining": "กำลังเข้า", "active": "ทำงานอยู่", "leaving": "กำลังออก", "left": "ออกแล้ว"},
    "licenses.kind": {"perpetual": "ซื้อขาด", "subscription": "Subscription", "oem": "OEM", "volume": "Volume"},
    "licenses.per": {"device": "ต่อเครื่อง", "user": "ต่อผู้ใช้"},
    "software.kind": {"commercial": "ลิขสิทธิ์", "freeware": "Freeware", "open_source": "Open source"},
    "software.status": {"approved": "อนุมัติ", "restricted": "ใช้ได้บางแผนก", "retired": "เลิกใช้"},
}
SEALED = ("[redacted]", "changed")


def action(a: str) -> str:
    return ACTION_TH.get(a) or next((th for re_, th in ACTION_END if re.search(re_, a)), a)


def value(v: Any, module: str, field: str) -> str:
    """One before/after cell as the page shows it, minus the page's "—" for nothing."""
    if v is None or v == "":
        return ""
    if isinstance(v, bool):
        return "ใช่" if v else "ไม่ใช่"
    if isinstance(v, str):
        if v in SEALED:
            return "(เปลี่ยน)"
        if th := (VALUE_TH.get(f"{module}.{field}") or VALUE_TH.get(field) or {}).get(v):
            return th
        try:
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
                return thai_date(date.fromisoformat(v))
            if re.match(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", v):
                return thai_date(datetime.fromisoformat(v), with_time=True)
        except ValueError:
            pass
        return v
    if isinstance(v, dict | list):
        return json.dumps(v, ensure_ascii=False)
    return str(v)
