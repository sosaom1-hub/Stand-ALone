/**
 * The second sign-in step and the first 2FA set-up, shown in the login card after the
 * password. The code field takes a paste with spaces and sends itself at 6 digits; a backup code can be used
 * instead. Set-up: QR (server-made SVG, re-built here from its shapes only) + the key to type by hand → a code
 * to confirm → the 10 backup codes, shown once, before going in. Text goes in as text through h().
 */
import { auth, type MfaStep, type User } from "../api/auth";
import { BRAND } from "../lib/branding";
import { errText } from "../api/client";
import { h } from "../lib/dom";
import { icon } from "./kit";
import "../styles/mfa.css";

const HOW = "เปิด Microsoft Authenticator › + › บัญชีอื่น (Google, Facebook ฯลฯ) › สแกน QR";

// ---- the QR: only shapes survive (no script, no event handlers, no style, no links) -------------------------
const SHAPES = new Set(["svg", "g", "path", "rect"]);
const ATTRS = new Set(["xmlns", "viewbox", "width", "height", "d", "x", "y", "fill", "stroke", "class", "transform",
  "shape-rendering", "stroke-width"]);

export function safeSvg(text: string): SVGSVGElement | null {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (root.tagName.toLowerCase() !== "svg" || doc.querySelector("parsererror")) return null;
  const copy = (src: Element): Element | null => {
    const tag = src.tagName.toLowerCase();
    if (!SHAPES.has(tag)) return null;
    const out = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const a of [...src.attributes]) if (ATTRS.has(a.name.toLowerCase())) out.setAttribute(a.name, a.value);
    for (const c of [...src.children]) { const k = copy(c); if (k) out.append(k); }
    return out;
  };
  const svg = copy(root);
  if (!(svg instanceof SVGSVGElement)) return null;
  // fit the box the page gives it: without a viewBox a fixed-size QR is cut to one corner, not scaled
  const w = Number(svg.getAttribute("width")), hh = Number(svg.getAttribute("height"));
  if (!svg.hasAttribute("viewBox") && w > 0 && hh > 0) svg.setAttribute("viewBox", `0 0 ${w} ${hh}`);
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  return svg;
}

// ---- shared pieces ------------------------------------------------------------------------------------------

export function codeInput(name: string): HTMLInputElement {
  return h("input", { id: `mfa-${name}`, name, inputmode: "numeric", autocomplete: "one-time-code", maxlength: "11",
    pattern: "[0-9 ]*", spellcheck: "false", required: true, "aria-describedby": "mfa-how" });
}

/** digits only; true at six */
export function sixDigits(input: HTMLInputElement): string | null {
  const d = input.value.replace(/\D/g, "");
  return d.length === 6 ? d : null;
}

function countdown(seconds: number, onEnd: () => void): HTMLElement {
  const el = h("span", { class: "mfa-time", "data-countdown": "", "aria-live": "off" });
  const end = Date.now() + seconds * 1000;
  const paint = () => {
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    el.textContent = `เหลือเวลา ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    return left;
  };
  paint();
  const t = window.setInterval(() => {
    if (!el.isConnected) { window.clearInterval(t); return; }
    if (paint() === 0) { window.clearInterval(t); onEnd(); }
  }, 1000);
  return el;
}

function rememberBox(): HTMLInputElement {
  return h("input", { type: "checkbox", name: "remember_device", id: "mfa-remember" });
}

function hello(title: string, lead: string): HTMLElement {
  return h("div", { class: "lg-hello" }, h("p", { class: "lg-greet" }, "ยืนยันตัวตน 2 ขั้น"), h("h1", {}, title), h("p", { class: "lg-lead" }, lead));
}

// ---- sign in: code or backup code ---------------------------------------------------------------------------

export function mfaCodeForm(o: { step: MfaStep; onDone: (u: User) => void; onBack: () => void; onFail: () => void }): HTMLFormElement {
  let backup = false;
  let busy = false;
  const msg = h("p", { class: "lg-err", role: "alert" });
  const remember = rememberBox();
  const code = codeInput("code");
  const backupIn = h("input", { id: "mfa-backup_code", name: "backup_code", autocomplete: "off", spellcheck: "false",
    autocapitalize: "off", placeholder: "xxxx-xxxx", maxlength: "9" });
  const label = h("label", { for: "mfa-code" }, "รหัส 6 หลักจากแอป");
  const box = h("div", { class: "lg-input" }, h("span", { class: "lg-ic", "aria-hidden": "true" }, icon("shield", { size: 18 })), code);
  const swap = h("button", { type: "button", class: "mfa-link", "data-act": "use-backup" }, "ใช้รหัสสำรอง");
  const back = h("button", { type: "button", class: "mfa-link", "data-act": "back" }, "‹ กลับไปใส่รหัสผ่าน");
  const submit = h("button", { class: "lg-submit", type: "submit" }, h("span", { class: "lg-btn-label" }, "ยืนยัน"));
  const form = h("form", { id: "mfa", novalidate: true },
    hello("ใส่รหัสยืนยัน", "รหัส 6 หลักจาก Microsoft Authenticator ในมือถือของคุณ"),
    h("div", { class: "lg-field" }, label, box),
    h("p", { class: "mfa-how", id: "mfa-how" }, countdown(o.step.expires_in, () => {
      msg.textContent = "หมดเวลา — กลับไปใส่รหัสผ่านอีกครั้ง";
      code.disabled = backupIn.disabled = submit.disabled = true;
    })),
    h("label", { class: "lg-check", for: "mfa-remember" }, remember, h("span", {}, "จำเครื่องนี้ 30 วัน")),
    msg, submit, h("div", { class: "mfa-links" }, swap, back));

  swap.addEventListener("click", () => {
    backup = !backup;
    label.textContent = backup ? "รหัสสำรอง (ใช้ได้ครั้งเดียว)" : "รหัส 6 หลักจากแอป";
    label.setAttribute("for", backup ? "mfa-backup_code" : "mfa-code");
    box.replaceChild(backup ? backupIn : code, backup ? code : backupIn);
    swap.textContent = backup ? "ใช้รหัสจากแอป" : "ใช้รหัสสำรอง";
    msg.textContent = "";
    (backup ? backupIn : code).focus();
  });
  back.addEventListener("click", o.onBack);
  code.addEventListener("input", () => { if (sixDigits(code)) form.requestSubmit(); });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const digits = sixDigits(code);
    const proof = backup ? { backup_code: backupIn.value.trim() } : digits ? { code: digits } : null;
    if (!proof || ("backup_code" in proof && !proof.backup_code)) { msg.textContent = backup ? "ใส่รหัสสำรอง" : "ใส่รหัส 6 หลัก"; return; }
    busy = true; submit.disabled = true; msg.textContent = "";
    try {
      o.onDone(await auth.loginMfa(o.step.challenge, proof, remember.checked));
    } catch (err) {
      msg.textContent = errText(err, "เกิดข้อผิดพลาดที่ไม่คาดคิด");
      code.value = ""; backupIn.value = "";
      (backup ? backupIn : code).focus();
      o.onFail();
    } finally {
      busy = false; submit.disabled = false;
    }
  });
  queueMicrotask(() => code.focus());
  return form;
}

// ---- first set-up -------------------------------------------------------------------------------------------

export function mfaSetupForm(o: { step: MfaStep; onDone: (u: User) => void; onBack: () => void; onFail: () => void }): HTMLElement {
  const wrap = h("div", { class: "mfa-setup" });
  const msg = h("p", { class: "lg-err", role: "alert" });
  const qr = h("div", { class: "mfa-qr", "aria-label": "QR สำหรับสแกน" }, h("span", { class: "mfa-wait" }, "กำลังสร้าง QR…"));
  const key = h("code", { class: "mfa-key", "data-key": "" });
  const code = codeInput("code");
  const remember = rememberBox();
  const back = h("button", { type: "button", class: "mfa-link", "data-act": "back" }, "‹ กลับไปใส่รหัสผ่าน");
  const submit = h("button", { class: "lg-submit", type: "submit" }, h("span", { class: "lg-btn-label" }, "ยืนยันและเปิดใช้"));
  let busy = false;
  const form = h("form", { id: "mfa-setup", novalidate: true },
    hello("ตั้งค่ายืนยัน 2 ขั้น", "ทุกบัญชีต้องใช้รหัสจากมือถือร่วมกับรหัสผ่าน ตั้งครั้งเดียว"),
    h("ol", { class: "mfa-steps" },
      h("li", {}, HOW),
      h("li", {}, "สแกนไม่ได้? พิมพ์รหัสนี้แทน (ชนิด: ตามเวลา)"),
      h("li", {}, "ใส่รหัส 6 หลักที่แอปแสดง")),
    qr, key,
    h("div", { class: "lg-field" }, h("label", { for: "mfa-code" }, "รหัส 6 หลักจากแอป"),
      h("div", { class: "lg-input" }, h("span", { class: "lg-ic", "aria-hidden": "true" }, icon("shield", { size: 18 })), code)),
    h("p", { class: "mfa-how", id: "mfa-how" }, countdown(o.step.expires_in, () => {
      msg.textContent = "หมดเวลา — กลับไปใส่รหัสผ่านอีกครั้ง";
      code.disabled = submit.disabled = true;
    })),
    h("label", { class: "lg-check", for: "mfa-remember" }, remember, h("span", {}, "จำเครื่องนี้ 30 วัน")),
    msg, submit, h("div", { class: "mfa-links" }, back));
  wrap.append(form);

  auth.mfaSetup(o.step.challenge).then((e) => {
    const svg = safeSvg(e.qr_svg);
    qr.replaceChildren(svg ?? h("span", { class: "mfa-wait" }, "แสดง QR ไม่ได้ — พิมพ์รหัสด้านล่างแทน"));
    key.textContent = e.secret_b32.replace(/(.{4})(?=.)/g, "$1 ");
    code.focus();
  }).catch((err) => { msg.textContent = errText(err, "เกิดข้อผิดพลาดที่ไม่คาดคิด"); });

  back.addEventListener("click", o.onBack);
  code.addEventListener("input", () => { if (sixDigits(code)) form.requestSubmit(); });
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const digits = sixDigits(code);
    if (busy) return;
    if (!digits) { msg.textContent = "ใส่รหัส 6 หลัก"; return; }
    busy = true; submit.disabled = true; msg.textContent = "";
    try {
      const r = await auth.mfaConfirm(o.step.challenge, digits, remember.checked);
      wrap.replaceChildren(backupCodes(r.backupCodes, () => o.onDone(r.user)));
    } catch (err) {
      msg.textContent = errText(err, "เกิดข้อผิดพลาดที่ไม่คาดคิด");
      code.value = "";
      code.focus();
      o.onFail();
    } finally {
      busy = false; submit.disabled = false;
    }
  });
  return wrap;
}

/** the backup codes, shown once: keep them (download / copy / print) before going in */
export function backupCodes(codes: string[], onEnter: () => void, enterLabel = "เข้าสู่ระบบ"): HTMLElement {
  const text = [`${BRAND.appName} — รหัสสำรองสำหรับยืนยัน 2 ขั้น (ใช้ได้รหัสละครั้ง)`, "", ...codes, ""].join("\n");
  const note = h("p", { class: "mfa-note", role: "status" });
  const download = h("button", { type: "button", class: "mfa-btn", "data-act": "download" }, icon("download", { size: 16 }), "ดาวน์โหลด .txt");
  download.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = h("a", { href: url, download: "backup-codes.txt" });
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const copy = h("button", { type: "button", class: "mfa-btn", "data-act": "copy" }, icon("copy", { size: 16 }), "คัดลอก");
  copy.addEventListener("click", () => {
    navigator.clipboard?.writeText(text).then(() => { note.textContent = "คัดลอกแล้ว"; }, () => { note.textContent = "คัดลอกไม่ได้ — ใช้ดาวน์โหลดแทน"; });
  });
  const print = h("button", { type: "button", class: "mfa-btn", "data-act": "print" }, icon("printer", { size: 16 }), "พิมพ์");
  print.addEventListener("click", () => window.print());
  const kept = h("input", { type: "checkbox", name: "kept", id: "mfa-kept" });
  const enter = h("button", { type: "button", class: "lg-submit", "data-act": "enter", disabled: true }, h("span", { class: "lg-btn-label" }, enterLabel));
  kept.addEventListener("change", () => { enter.disabled = !kept.checked; });
  enter.addEventListener("click", () => { if (kept.checked) onEnter(); });
  return h("div", { class: "mfa-backup" },
    hello("เก็บรหัสสำรอง", "ใช้แทนรหัสจากแอปเมื่อมือถือหาย รหัสละครั้ง — ระบบจะไม่แสดงรหัสชุดนี้อีก"),
    h("ol", { class: "mfa-codes", "data-backup-codes": "" }, ...codes.map((c) => h("li", { class: "mono" }, c))),
    h("div", { class: "mfa-actions" }, download, copy, print), note,
    h("label", { class: "lg-check", for: "mfa-kept" }, kept, h("span", {}, "เก็บรหัสสำรองแล้ว")),
    enter);
}
