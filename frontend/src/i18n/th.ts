export const th = {
  login: { title: "เข้าสู่ระบบ", username: "ชื่อผู้ใช้", password: "รหัสผ่าน", submit: "เข้าสู่ระบบ", busy: "กำลังเข้าสู่ระบบ…" },
  changePw: {
    title: "ตั้งรหัสผ่านใหม่",
    lead: "บัญชีนี้ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน",
    current: "รหัสผ่านปัจจุบัน (ชั่วคราว)",
    next: "รหัสผ่านใหม่ (อย่างน้อย 12 ตัวอักษร)",
    confirm: "ยืนยันรหัสผ่านใหม่",
    submit: "บันทึกรหัสผ่าน",
    mismatch: "รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน",
  },
  // §37 side rail: group headings and menu names (ui/nav-items.ts)
  nav: {
    label: "เมนูหลัก", collapse: "ย่อเมนู", expand: "กางเมนู", more: "เพิ่มเติม", barFloors: "ผัง", barAssets: "ทรัพย์สิน",
    groups: { overview: "ภาพรวม", assets: "ทรัพย์สิน", routine: "งานประจำ", system: "ระบบ" },
    home: "หน้าแรก", floors: "ผังอาคาร (3D/2D)", assets: "ทะเบียนทรัพย์สิน", sites: "ไซต์งาน", import: "นำเข้าข้อมูล", reports: "รายงาน",
    history: "ประวัติการเปลี่ยนแปลง", audit: "Audit Log", users: "ผู้ใช้และสิทธิ์", database: "ฐานข้อมูล",
  },
  shell: { logout: "ออกจากระบบ", theme: "สลับโหมดสว่าง/มืด", sidebar: "ซ่อน/แสดงแถบด้านข้าง", stage: "ผังชั้นจะแสดงที่นี่" },
  roles: { admin: "Admin", it_system: "IT System", it_support: "IT Support", it_operator: "IT Operator" },
  tabs: [
    { id: "dashboard", icon: "dashboard", label: "ภาพรวม" },
    { id: "assets", icon: "monitor", label: "อุปกรณ์" },
    { id: "racks", icon: "server-cog", label: "ตู้ Rack" },
    { id: "alerts", icon: "bell", label: "แจ้งเตือน" },
    { id: "data", icon: "database", label: "ข้อมูล" },
  ],
  comingSoon: "ส่วนนี้กำลังพัฒนา",
} as const;
