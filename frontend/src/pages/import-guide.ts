/**
 * The import page's "get started" half: progress steps, the two starter workbooks and a
 * detailed how-to. Everything here describes backend/app/importer — keep it in step with plan.py / values.py.
 */
import { importsApi } from "../api/imports";
import { h } from "../lib/dom";
import { type IconName, icon, segmented } from "../ui/kit";

// ---- progress steps ---------------------------------------------------------------------------------
export type Step = 1 | 2 | 3 | 4 | 5; // 5 = all done
const STEPS: { icon: IconName; title: string; body: string }[] = [
  { icon: "download", title: "เตรียมไฟล์", body: "ใช้ไฟล์ตัวอย่างหรือแม่แบบ" },
  { icon: "upload", title: "อัปโหลดให้ระบบตรวจ", body: "ยังไม่บันทึกอะไร" },
  { icon: "search", title: "อ่านผล & เลือกรายการ", body: "ติ๊กรายการที่ต้องตรวจ" },
  { icon: "shield", title: "ยืนยันนำเข้า", body: "สำรองฐานข้อมูลก่อนเสมอ" },
];

export function createSteps(): { el: HTMLElement; set(step: Step): void } {
  const items = STEPS.map((s, i) => h("li", { class: "imp-step", "data-step": String(i + 1) },
    h("span", { class: "imp-step-n" }, h("b", {}, String(i + 1)), icon("check", { size: 14, className: "imp-step-done" })),
    h("span", { class: "imp-step-t" }, h("b", {}, s.title), h("small", {}, s.body))));
  const el = h("ol", { class: "imp-steps", "aria-label": "ขั้นตอนการนำเข้า" }, ...items);
  function set(step: Step): void {
    items.forEach((li, i) => {
      const n = i + 1;
      li.dataset["state"] = n < step ? "done" : n === step ? "now" : "next";
      if (n === step) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    });
  }
  set(1);
  return { el, set };
}

// ---- starter workbooks ------------------------------------------------------------------------------
const OUTCOMES: [string, string][] = [
  ["ok", "จะสร้าง"], ["warn", "ต้องตรวจ"], ["", "ข้าม (สาขา)"], ["", "ข้าม (รอซื้อ)"], ["", "รวมซ้ำข้ามชีต"],
  ["", "ค่าขัดกัน"], ["down", "ผิดพลาด"], ["", "ห้อง Store"], ["", "เครื่องเช่า"], ["", "ผังชั้น"], ["", "ต้องทำต่อ"],
];

export function templates(): HTMLElement {
  const demo = h("article", { class: "imp-tpl", "data-tone": "accent" },
    h("div", { class: "imp-tpl-head" },
      h("span", { class: "imp-tpl-ic" }, icon("table", { size: 22 })),
      h("div", {}, h("span", { class: "imp-eyebrow" }, "แนะนำสำหรับครั้งแรก"), h("h3", {}, "ไฟล์ตัวอย่าง (Demo)"))),
    h("p", {}, "ทะเบียนทรัพย์สินจำลอง 9 ชีต 21 แถว ครบทุกผลลัพธ์ที่ระบบตรวจเจอ — แต่ละแถวมีคอลัมน์สีเหลือง ",
      h("b", {}, "“ผลที่คาดไว้”"), " บอกว่าจะออกมาเป็นแบบไหน และชีต “อ่านก่อน” สรุปกติกาทั้งหมด"),
    h("ul", { class: "imp-chips", "aria-label": "ผลลัพธ์ที่มีในไฟล์ตัวอย่าง" },
      ...OUTCOMES.map(([tone, t]) => h("li", { "data-tone": tone || undefined }, h("i", { class: "imp-dot", "aria-hidden": "true" }), t))),
    h("div", { class: "imp-tpl-foot" },
      h("a", { id: "import-demo", class: "btn pri", href: importsApi.templateUrl("demo"), download: "" },
        icon("download"), "ดาวน์โหลดไฟล์ตัวอย่าง"),
      h("small", {}, icon("lock", { size: 13 }), "อัปโหลดกลับมาลองได้ทันที — Serial ขึ้นต้น DEMO- ระบบไม่ให้นำเข้าจริง")));
  const blank = h("article", { class: "imp-tpl", "data-tone": "teal" },
    h("div", { class: "imp-tpl-head" },
      h("span", { class: "imp-tpl-ic" }, icon("copy", { size: 22 })),
      h("div", {}, h("span", { class: "imp-eyebrow" }, "พร้อมกรอกข้อมูลจริง"), h("h3", {}, "แม่แบบเปล่า"))),
    h("p", {}, "ชีตและหัวคอลัมน์ที่ระบบรู้จักครบ ไม่มีข้อมูล — กรอกข้อมูลจริงแล้วอัปโหลดได้เลย หรือคัดลอกหัวคอลัมน์ไปใช้กับทะเบียนเดิม"),
    h("ul", { class: "imp-facts" },
      h("li", {}, icon("check", { size: 14 }), "หัวตารางสีน้ำเงิน ตรึงแถวและมีตัวกรองให้แล้ว"),
      h("li", {}, icon("check", { size: 14 }), "ลำดับคอลัมน์สลับได้ ลบคอลัมน์ที่ไม่ใช้ได้"),
      h("li", {}, icon("check", { size: 14 }), "ชีต “อ่านก่อน” อธิบายค่าที่ใส่ได้ในแต่ละช่อง")),
    h("div", { class: "imp-tpl-foot" },
      h("a", { id: "import-blank", class: "btn", href: importsApi.templateUrl("blank"), download: "" },
        icon("download"), "ดาวน์โหลดแม่แบบเปล่า")));
  return h("div", { class: "imp-tpls" }, demo, blank);
}

// ---- detailed guide ---------------------------------------------------------------------------------
type Tab = "prepare" | "columns" | "values" | "results" | "commit" | "faq";

const table = (head: string[], rows: (string | Node)[][], cls = "") =>
  h("div", { class: "imp-tablewrap" }, h("table", { class: "data-table imp-gtable " + cls },
    h("thead", {}, h("tr", {}, ...head.map((c) => h("th", { scope: "col" }, c)))),
    h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((c, i) => i === 0 ? h("th", { scope: "row" }, c) : h("td", {}, c)))))));
const code = (...xs: string[]) => h("span", { class: "imp-codes" }, ...xs.map((x) => h("code", {}, x)));
const tip = (ic: IconName, title: string, body: string | Node) =>
  h("div", { class: "imp-tip" }, h("span", { class: "imp-tip-ic" }, icon(ic, { size: 16 })), h("div", {}, h("b", {}, title), h("p", {}, body)));

function prepare(): HTMLElement {
  return h("div", { class: "imp-gpanel" },
    h("ol", { class: "imp-check" },
      h("li", {}, h("span", {}, h("b", {}, "บันทึกเป็น .xlsx"), " — ไม่เกิน 20MB ถ้าเป็น CSV ให้เปิดใน Excel แล้ว Save As เป็น Excel Workbook")),
      h("li", {}, h("span", {}, h("b", {}, "หัวตารางอยู่ใน 6 แถวแรก"), " ของแต่ละชีต และต้องมีหัวคอลัมน์ที่ระบบรู้จักอย่างน้อย 2 ช่อง")),
      h("li", {}, h("span", {}, h("b", {}, "ตั้งชื่อชีตตามตาราง"), " ด้านล่าง ชีตชื่ออื่นระบบจะไม่อ่าน (ใช้จดบันทึกได้)")),
      h("li", {}, h("span", {}, h("b", {}, "หนึ่งแถวต่อหนึ่งเครื่อง"), " และใส่ Serial ทุกแถวที่ทำได้ — Serial คือกุญแจรวมแถวซ้ำและกันนำเข้าซ้ำ")),
      h("li", {}, h("span", {}, h("b", {}, "ตารางวางเคียงกันได้"), " — คอลัมน์ “No.” หรือ “ลำดับ” แบ่งเป็นตารางใหม่"))),
    h("h4", {}, "ชีตที่ระบบอ่าน (เรียงตามลำดับความสำคัญ)"),
    table(["ชีต", "ใช้ทำอะไร", "สิ่งที่ควรรู้"], [
      ["USER Matrix · PC · PC Asset", "คอมพิวเตอร์และโน้ตบุ๊ก", "Service Tag / SN ใช้เป็นทั้ง Serial และ Service Tag · ใส่ประเภทใน Devices Type"],
      ["Monitor", "จอภาพ", "ไม่มีคอลัมน์ประเภทก็ได้"],
      ["AllPrinter", "เครื่องพิมพ์ทุกเครื่อง", "เครื่องเช่าให้ใส่ Serial ซ้ำในชีต Printer(FUJIFILM)"],
      ["Printer(FUJIFILM)", "สัญญาเช่าเครื่องถ่ายเอกสาร", "ไม่สร้างรายการใหม่ — จับคู่กับ AllPrinter ด้วย Serial แล้วตั้งเป็น “ไม่เป็นทรัพย์สิน: เช่า”"],
      ["UPS · CCTV+ Time Lapse", "UPS และกล้องวงจรปิด", "ช่อง User ของชีตนี้คือที่ตั้ง/แผนก ไม่ใช่ชื่อคน"],
      ["Devices", "อุปกรณ์อื่น ๆ", "ใส่ประเภทใน Devices Type — ถ้าไม่ใช่อุปกรณ์ IT จะนำเข้าเป็น “อื่น ๆ” อยู่ห้อง Store"],
      ["Devices (คุมนอก)", "ของที่คุมนอกทะเบียน", "นำเข้าเป็น “ไม่เป็นทรัพย์สิน: คุมนอกทะเบียน”"],
      ["VGA Card", "การ์ดจอ", "ใส่ Serial ของเครื่องที่ติดตั้งในช่อง “ติดตั้งที่เครื่อง”"],
      ["I Floor – V Floor", "ผังที่นั่ง", "Serial ที่อยู่ในชีตนี้ตั้ง “ชั้นเริ่มต้น” ให้อุปกรณ์"],
    ]),
    tip("info", "Serial เดียวกันอยู่หลายชีต", "ระบบรวมเป็นรายการเดียว ถ้าค่าไม่ตรงกันจะใช้ค่าจากชีตที่อยู่บนกว่าในตาราง และแสดงใน “ค่าที่ขัดกัน” ให้ดู"));
}

function columns(): HTMLElement {
  return h("div", { class: "imp-gpanel" },
    h("p", { class: "imp-lead" }, "ระบบหาคอลัมน์จากชื่อหัวตาราง ไม่สนลำดับ ตัวพิมพ์เล็ก/ใหญ่ หรือช่องว่างเกิน — คอลัมน์ที่ไม่รู้จักจะถูกข้ามไปเฉย ๆ"),
    table(["ข้อมูลในระบบ", "หัวคอลัมน์ที่ใช้ได้", "ตัวอย่างค่า"], [
      ["Serial", code("Service Tag. / SN", "Serial Number", "หมายเลขเครื่อง"), "DEMO-PC001"],
      ["ยี่ห้อ", code("Brand", "Band", "Name"), "Dell"],
      ["รุ่น", code("Model", "รุ่น"), "OptiPlex 7010"],
      ["ประเภท", code("Devices Type", "Type", "Monitor Type", "รายละเอียด"), "PC, Notebook, Switch"],
      ["ชื่อเครื่อง", code("PC Name"), "HQ-ACC-01"],
      ["ผู้ถือครอง", code("User", "ผู้ถือครอง ณ ปัจจุบัน"), "สมชาย ใจดี"],
      ["ที่ตั้ง", code("Location", "Where House/Floor", "สถานี"), "Head Office"],
      ["สถานะ", code("Status"), "Active"],
      ["รหัสทรัพย์สิน", code("ID ทรัพย์สิน", "Fix Asset", "รหัสทรัพย์สิน", "ID"), "IT2025-01-0001"],
      ["ใบกำกับภาษี", code("อ้างอิงใบกำกับภาษี", "เลขที่ใบกำกับ", "วันที่ใบกำกับภาษี"), "INV-2568-0042 · 15/01/2025"],
      ["หมดประกัน", code("Warranty Expire"), "15/01/2028"],
      ["ราคา", code("ราคา", "Price"), "28,500"],
      ["IP", code("IP Address", "IPv4"), "10.10.1.21"],
      ["หมายเหตุ", code("หมายเหตุ", "Description"), "เครื่องฝ่ายบัญชี"],
      ["ข้อมูลเพิ่มเติม", code("CPU", "Mail", "AnyDesk", "Capacity", "Room", "History", "วันที่รับ"), "เก็บไว้กับอุปกรณ์ ดูได้ในหน้ารายละเอียด"],
      ["สัญญาเช่า", code("เลขที่สัญญาเช่า", "วันที่เริ่มต้นสัญญาเช่า", "ระยะเวลาเช่า (เดือน)"), "FF-HQ-2025-001 · 36"],
      ["การ์ดจอ", code("ติดตั้งที่เครื่อง"), "DEMO-PC007"],
    ], "cols"),
    tip("tag", "รหัสทรัพย์สิน", h("span", {}, "ต้องเป็นรูปแบบ ", h("code", {}, "IT2025-01-0001"), " หรือ ",
      h("code", {}, "EQ2025-01-0001"), " — ถ้าหลายแถวใช้รหัสเดียวกัน แถวแรกได้รหัส ที่เหลือเก็บไว้เป็นข้อมูลเพิ่มเติม ไม่มีอะไรหาย")));
}

function values(): HTMLElement {
  return h("div", { class: "imp-gpanel" },
    h("div", { class: "imp-gcards" },
      h("section", { class: "imp-gcard" }, h("h4", {}, icon("radio-tower", { size: 16 }), "สถานะ (Status)"),
        table(["ในไฟล์", "ในระบบ"], [
          ["Active", "ใช้งาน"], ["Instock · Standby", "สำรอง"], ["Sell", "จำหน่ายแล้ว"],
          ["Wait for buy", "ข้าม — ยังไม่มีของ"], ["ว่าง / ค่าอื่น", "ใช้งาน + แจ้งเตือนในปัญหา"]], "mini")),
      h("section", { class: "imp-gcard" }, h("h4", {}, icon("building", { size: 16 }), "ที่ตั้ง (Location)"),
        h("p", {}, "นำเข้าเฉพาะสำนักงานใหญ่ ค่าที่นับเป็นสำนักงานใหญ่:"),
        code("Head Office", "สำนักงานใหญ่", "Stock IT", "IT"),
        h("p", {}, "ชื่อสาขาอื่น → ", h("b", {}, "ข้าม (สาขา)"), " · ช่องว่าง → ", h("b", {}, "ต้องตรวจ"), " ระบบไม่เดาให้")),
      h("section", { class: "imp-gcard" }, h("h4", {}, icon("calendar", { size: 16 }), "วันที่"),
        h("p", {}, "ใช้วันที่ของ Excel หรือพิมพ์เป็นข้อความก็ได้ ปี พ.ศ. แปลงให้อัตโนมัติ"),
        code("15/01/2025", "15/01/2568", "2025-01-15"),
        h("p", {}, "อ่านเป็น วัน/เดือน/ปี เสมอ วันที่ที่เป็นไปไม่ได้ เช่น 31/13/2027 → ", h("b", {}, "ผิดพลาด"), " และช่องนั้นจะว่าง")),
      h("section", { class: "imp-gcard" }, h("h4", {}, icon("tag", { size: 16 }), "ราคา"),
        code("28500", "28,500", "฿28,500", "30,000++"),
        h("p", {}, "ถ้าเป็นข้อความ เช่น “รอใบเสนอราคา” ระบบเก็บไว้เป็นหมายเหตุราคา ไม่ทิ้ง")),
      h("section", { class: "imp-gcard" }, h("h4", {}, icon("layers", { size: 16 }), "ประเภทที่รู้จัก"),
        code("PC", "Notebook", "Mini PC", "Server", "Monitor", "Printer", "UPS", "Switch", "Access Point", "Firewall",
          "Router", "NAS", "HDD", "CCTV", "NVR", "Webcam", "Microphone", "Tablet", "Phone", "Drone", "GPU"),
        h("p", {}, "ประเภทอื่นนำเข้าเป็น “อื่น ๆ” อยู่ห้อง Store และจำชื่อประเภทเดิมไว้")),
      h("section", { class: "imp-gcard" }, h("h4", {}, icon("eye-off", { size: 16 }), "ค่าที่ถือว่าว่าง"),
        code("-", "--", "N/A", "None", "#N/A", "#VALUE!", "#REF!"),
        h("p", {}, "สูตรใน Excel ระบบอ่านผลลัพธ์ที่คำนวณแล้ว — บันทึกไฟล์ใน Excel ก่อนอัปโหลด"))));
}

const RESULTS: [string, string, string, string][] = [
  ["ok", "จะสร้าง", "รายการใหม่ที่ข้อมูลพร้อม", "ไม่ต้องทำอะไร — ถูกนำเข้าเมื่อกดยืนยัน"],
  ["warn", "ต้องตรวจ", "ไม่มี Serial หรือไม่แน่ใจว่าอยู่สำนักงานใหญ่", "ติ๊กเลือกรายการที่ต้องการ ที่ไม่ติ๊กจะไม่ถูกนำเข้า"],
  ["", "มีในระบบแล้ว", "Serial นี้มีอยู่แล้ว", "ระบบไม่เขียนทับ — เปิดดูส่วนต่างแล้วแก้ในหน้าอุปกรณ์เองถ้าต้องการ"],
  ["", "ข้าม (สาขา)", "ที่ตั้งไม่ใช่สำนักงานใหญ่", "ถ้าที่จริงอยู่สำนักงานใหญ่ แก้ Location ในไฟล์แล้วอัปโหลดใหม่"],
  ["", "ข้าม (รอซื้อ)", "สถานะ Wait for buy", "ยังไม่มีของจริง จึงไม่นำเข้า"],
  ["down", "ผิดพลาด", "เซลล์ที่อ่านไม่ได้ เช่น วันที่หรือราคาผิด", "ดูใน “ปัญหาในไฟล์” แก้ในไฟล์แล้วอัปโหลดใหม่ (รายการยังนำเข้าได้ แต่ช่องนั้นว่าง)"],
];

function results(): HTMLElement {
  return h("div", { class: "imp-gpanel" },
    h("p", { class: "imp-lead" }, "หลังอัปโหลด ระบบแสดงตัวเลขสรุป 6 ช่อง ตารางต่อชีต และรายละเอียดที่เปิดดูได้ — ทั้งหมดนี้ยังไม่ถูกบันทึก"),
    h("ul", { class: "imp-results" }, ...RESULTS.map(([tone, name, why, todo]) =>
      h("li", { "data-tone": tone || undefined },
        h("span", { class: "imp-res-name" }, h("i", { class: "imp-dot", "aria-hidden": "true" }), name),
        h("span", { class: "imp-res-why" }, why), h("span", { class: "imp-res-todo" }, todo)))),
    h("h4", {}, "ส่วนที่เปิดดูได้ใต้ตัวเลข"),
    table(["ส่วน", "บอกอะไร"], [
      ["สรุปต่อชีต", "แต่ละชีตมีกี่แถว จะสร้าง รวมซ้ำ ข้าม ต้องตรวจ ผิดพลาด เท่าไร"],
      ["มีในระบบแล้ว และค่าต่างกัน", "ค่าในระบบเทียบกับค่าในไฟล์ ทีละช่อง"],
      ["ค่าที่ขัดกันระหว่างชีต", "Serial เดียวกันแต่ค่าไม่ตรงกัน และค่าที่ระบบเลือกใช้"],
      ["ต้องทำต่อหลังนำเข้า", "งานที่ต้องตามทำ เช่น เลือกเครื่องแม่ของการ์ดจอ"],
      ["ปัญหาในไฟล์", "ชีต แถว ช่อง และค่าที่อ่านไม่ได้ — ใช้หาจุดที่ต้องแก้ในไฟล์"],
      ["ดาวน์โหลดรายงาน (.xlsx)", "ทุกอย่างข้างบนเป็นไฟล์ Excel ส่งต่อหรือกรองดูได้"],
    ]),
    tip("search", "แก้ไฟล์แล้วตรวจใหม่ได้ไม่จำกัด", "การตรวจไม่บันทึกอะไร อัปโหลดไฟล์ที่แก้แล้วซ้ำได้จนกว่าผลจะเป็นที่พอใจ"));
}

function commitGuide(): HTMLElement {
  const step = (n: number, title: string, body: string) =>
    h("li", {}, h("span", { class: "imp-tl-n" }, String(n)), h("div", {}, h("b", {}, title), h("p", {}, body)));
  return h("div", { class: "imp-gpanel" },
    h("ol", { class: "imp-timeline" },
      step(1, "กด “นำเข้า N รายการ”", "ปุ่มจะเปลี่ยนเป็นสีแดงเพื่อให้ยืนยันอีกครั้ง — ยังไม่มีอะไรถูกบันทึก"),
      step(2, "กดยืนยันอีกครั้ง", "ระบบสำรองฐานข้อมูลทั้งหมดก่อน ถ้าสำรองไม่สำเร็จจะหยุดทันทีและไม่บันทึกอะไร"),
      step(3, "บันทึกทั้งหมดในครั้งเดียว", "สำเร็จทั้งหมดหรือไม่บันทึกเลย ไม่มีการนำเข้าครึ่ง ๆ กลาง ๆ"),
      step(4, "ดูผลและตามงานต่อ", "ระบบบอกจำนวนที่นำเข้า ที่ข้าม และชื่อไฟล์สำรอง — อุปกรณ์ใหม่ขึ้นในหน้าอุปกรณ์ทั้งหมดทันที")),
    h("div", { class: "imp-gcards" },
      tip("shield", "ไม่เขียนทับของเดิม", "Serial ที่มีในระบบแล้วจะถูกข้ามเสมอ ระบบถือว่าข้อมูลในระบบเป็นต้นฉบับ"),
      tip("copy", "ไฟล์เดิมนำเข้าได้ครั้งเดียว", "ไฟล์ที่นำเข้าไปแล้วจะถูกปฏิเสธ ถ้าแก้ไฟล์แล้วนำเข้าอีก ระบบเพิ่มเฉพาะ Serial ใหม่"),
      tip("history", "ทุกรายการมีที่มา", "อุปกรณ์ที่นำเข้าจำชื่อชีตและแถวต้นทาง และมีประวัติ “นำเข้า” ในหน้ารายละเอียด"),
      tip("database", "ย้อนกลับได้", "ผู้ดูแลระบบกู้คืนจากไฟล์สำรอง pre-import-… ได้ในหน้าฐานข้อมูล")));
}

const FAQ: [string, string][] = [
  ["ใครนำเข้าข้อมูลได้บ้าง", "ผู้ที่มีสิทธิ์นำเข้าข้อมูลเท่านั้น (ผู้ดูแลระบบ และ IT System) — ผู้ใช้อื่นจะไม่เห็นหน้านี้"],
  ["ลองไฟล์ตัวอย่างแล้วจะมีข้อมูลปลอมเข้าระบบไหม", "ไม่มี — การตรวจไม่บันทึกอะไร และระบบไม่ให้ยืนยันนำเข้าไฟล์ที่มี Serial ขึ้นต้นด้วย DEMO-"],
  ["ใช้ไฟล์ตัวอย่างเป็นแม่แบบได้ไหม", "ได้ ลบแถวตัวอย่างทั้งหมดและคอลัมน์ “ผลที่คาดไว้” แล้วใส่ข้อมูลจริง หรือใช้แม่แบบเปล่าซึ่งไม่มีแถวตัวอย่างเลย"],
  ["ข้อมูลในไฟล์ใหม่กว่าในระบบ ทำไมไม่อัปเดต", "ระบบไม่เขียนทับเพื่อกันข้อมูลที่แก้ในระบบแล้วหาย ดูส่วนต่างใน “มีในระบบแล้ว” แล้วแก้ในหน้าอุปกรณ์"],
  ["แถวที่ไม่มี Serial นำเข้าได้ไหม", "ได้ แต่ต้องติ๊กเลือกในรายการ “ต้องตรวจ” — และระบบรวมแถวซ้ำหรือกันนำเข้าซ้ำให้ไม่ได้ ควรเติม Serial ก่อนถ้ามี"],
  ["อัปโหลดแล้วขึ้นว่า “ไฟล์นี้นำเข้าไปแล้ว”", "ไฟล์นี้ (เนื้อหาเดียวกันทุกไบต์) เคยถูกยืนยันนำเข้าแล้ว ถ้ามีรายการใหม่ให้เพิ่มลงไฟล์แล้วบันทึกใหม่"],
  ["อัปโหลดแล้วขึ้นว่าเปิดไฟล์ไม่ได้", "ไฟล์อาจมีรหัสผ่าน เสียหาย หรือเป็น .xls / CSV — เปิดใน Excel แล้ว Save As เป็น Excel Workbook (.xlsx)"],
];

function faq(): HTMLElement {
  return h("div", { class: "imp-gpanel imp-faq" }, ...FAQ.map(([q, a]) =>
    h("details", {}, h("summary", {}, icon("chevron-right", { size: 16 }), q), h("p", {}, a))));
}

const TABS: { value: Tab; label: string; icon: IconName; build: () => HTMLElement }[] = [
  { value: "prepare", label: "เตรียมไฟล์", icon: "archive", build: prepare },
  { value: "columns", label: "หัวคอลัมน์", icon: "columns", build: columns },
  { value: "values", label: "ค่าในเซลล์", icon: "sliders", build: values },
  { value: "results", label: "อ่านผลตรวจ", icon: "search", build: results },
  { value: "commit", label: "ยืนยัน & หลังนำเข้า", icon: "shield", build: commitGuide },
  { value: "faq", label: "คำถามที่พบบ่อย", icon: "help", build: faq },
];

export function guide(): HTMLElement {
  const panel = h("div", { class: "imp-gbody", role: "region", "aria-live": "polite" });
  const built = new Map<Tab, HTMLElement>();
  const show = (t: Tab) => {
    const def = TABS.find((x) => x.value === t);
    if (!def) return;
    let p = built.get(def.value);
    if (!p) { p = def.build(); built.set(def.value, p); }
    panel.setAttribute("aria-label", def.label);
    panel.replaceChildren(p);
  };
  const tabs = segmented<Tab>({ label: "หัวข้อวิธีใช้งาน", value: "prepare",
    options: TABS.map((t) => ({ value: t.value, label: t.label, icon: t.icon, id: `imp-tab-${t.value}` })), onChange: show });
  show("prepare");
  return h("section", { class: "imp-guide", "aria-labelledby": "imp-guide-title" },
    h("div", { class: "imp-guide-head" },
      h("span", { class: "imp-tpl-ic" }, icon("help", { size: 20 })),
      h("div", {}, h("h3", { id: "imp-guide-title" }, "วิธีใช้งานโดยละเอียด"),
        h("small", {}, "ทุกอย่างที่ระบบทำกับไฟล์ของคุณ ตั้งแต่เตรียมไฟล์จนถึงหลังนำเข้า"))),
    h("div", { class: "imp-tabs" }, tabs.el), panel);
}
