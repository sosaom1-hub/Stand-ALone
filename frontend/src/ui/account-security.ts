/**
 * Account menu › ความปลอดภัย: one's own 2FA. Shows whether it is on, backup codes left and remembered
 * browsers; new backup codes (code from the app first), a new phone (code or backup code first; the old phone works
 * until the new one is confirmed), forget every remembered browser. While 2FA is off and not required, turn it on.
 * A native <dialog>; text goes in as text through h().
 */
import { auth, type MfaStatus } from "../api/auth";
import { errText } from "../api/client";
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { button, iconButton } from "./kit";
import { backupCodes, codeInput, safeSvg, sixDigits } from "./mfa-step";
import "../styles/mfa.css";


export function openAccountSecurity(): HTMLDialogElement {
  const body = h("div", { class: "sec-body" }, h("p", { class: "note" }, "กำลังโหลด…"));
  const close = iconButton({ icon: "x", label: "ปิด", onClick: () => dlg.close() });
  const dlg = h("dialog", { class: "sec-dlg", "aria-labelledby": "sec-title" },
    h("header", { class: "sec-head" }, h("h2", { id: "sec-title" }, "ความปลอดภัย"), close), body) as HTMLDialogElement;
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");

  const err = () => h("p", { class: "err", role: "alert" });

  async function overview(): Promise<void> {
    let st: MfaStatus;
    try { st = await auth.mfaStatus(); } catch (e) { body.replaceChildren(h("p", { class: "err", role: "alert" }, errText(e))); return; }
    const on = st.enabled_at !== null;
    const rows = on
      ? [h("p", { class: "sec-state ok" }, `เปิดใช้ยืนยัน 2 ขั้นแล้ว · ตั้งเมื่อ ${dateTime(st.enabled_at)}`),
        h("p", { "data-left": "" }, `รหัสสำรองเหลือ ${st.backup_codes_left} รหัส`),
        h("p", { "data-devices": "" }, `เครื่องที่จำไว้ ${st.trusted_devices} เครื่อง`)]
      : [h("p", { class: "sec-state" }, "ยังไม่เปิดใช้ยืนยัน 2 ขั้น"),
        h("p", { class: "note" }, "เปิดใช้เพื่อให้การเข้าสู่ระบบต้องใช้รหัสจาก Microsoft Authenticator ในมือถือด้วย")];
    const acts: HTMLElement[] = [];
    const tag = (b: HTMLElement, act: string) => { b.dataset["act"] = act; return b; };
    if (on) {
      acts.push(tag(button({ label: "สร้างรหัสสำรองชุดใหม่", size: "sm", variant: "secondary", onClick: () => askCode(
        "สร้างรหัสสำรองชุดใหม่", "รหัสชุดเดิมจะใช้ไม่ได้ทันที", async (code) => showCodes(await auth.mfaNewCodes(code))) }), "new-codes"));
      acts.push(tag(button({ label: "ตั้ง Authenticator ในมือถือเครื่องใหม่", size: "sm", variant: "secondary", onClick: () => askCode(
        "มือถือเครื่องใหม่", "ใส่รหัสจากเครื่องเดิม (หรือรหัสสำรอง) ก่อน", async (code, backup) =>
          enrol(await auth.mfaReenroll(backup ? { backup_code: backup } : { code })), true) }), "new-phone"));
      let armed = false;
      const forget = button({ label: "ลืมทุกเครื่องที่จำไว้", size: "sm", variant: "ghost", onClick: () => {
        if (!armed) { armed = true; const l = forget.querySelector(".k-btn-label"); if (l) l.textContent = "ยืนยันลืมทุกเครื่อง?"; forget.dataset["variant"] = "danger"; return; }
        auth.mfaForgetDevices().then(() => void overview(), (e) => { body.append(h("p", { class: "err", role: "alert" }, errText(e))); });
      } });
      acts.push(tag(forget, "forget"));
    } else {
      const go = button({ label: "เปิดใช้ยืนยัน 2 ขั้น", size: "sm", variant: "primary", onClick: () => {
        go.setLoading(true);
        auth.mfaReenroll({}).then(enrol, (e) => { body.append(h("p", { class: "err", role: "alert" }, errText(e))); }).finally(() => go.setLoading(false));
      } });
      acts.push(tag(go, "turn-on"));
    }
    body.replaceChildren(...rows, h("div", { class: "sec-acts" }, ...acts));
  }

  /** a 6-digit code (or, when allowed, a backup code), then `then` */
  function askCode(title: string, lead: string, then: (code: string, backup?: string) => Promise<void>, allowBackup = false): void {
    const code = codeInput("code");
    const backupIn = h("input", { name: "backup_code", autocomplete: "off", placeholder: "หรือรหัสสำรอง xxxx-xxxx", maxlength: "9",
      "aria-label": "รหัสสำรอง" });
    const msg = err();
    let busy = false;
    const form = h("form", { class: "sec-form", novalidate: true },
      h("h3", {}, title), h("p", { class: "note", id: "mfa-how" }, lead),
      h("label", { for: "mfa-code" }, "รหัส 6 หลักจากแอป"), code,
      allowBackup ? backupIn : null, msg,
      h("div", { class: "sec-acts" }, button({ label: "ยกเลิก", size: "sm", variant: "ghost", onClick: () => void overview() }),
        button({ label: "ต่อไป", size: "sm", variant: "primary", type: "submit" })));
    const submit = async () => {
      const digits = sixDigits(code);
      const backup = backupIn.value.trim();
      if (busy || (!digits && !(allowBackup && backup))) { if (!busy) msg.textContent = "ใส่รหัส 6 หลัก"; return; }
      busy = true; msg.textContent = "";
      try { await then(digits ?? "", digits ? undefined : backup); }
      catch (e) { msg.textContent = errText(e); code.value = ""; backupIn.value = ""; code.focus(); }
      finally { busy = false; }
    };
    code.addEventListener("input", () => { if (sixDigits(code)) void submit(); });
    form.addEventListener("submit", (e) => { e.preventDefault(); void submit(); });
    body.replaceChildren(form);
    code.focus();
  }

  function enrol(e: { secret_b32: string; qr_svg: string }): void {
    const qr = h("div", { class: "mfa-qr", "aria-label": "QR สำหรับสแกน" });
    const svg = safeSvg(e.qr_svg);
    qr.replaceChildren(svg ?? h("span", { class: "mfa-wait" }, "แสดง QR ไม่ได้ — พิมพ์รหัสด้านล่างแทน"));
    askCode("สแกน QR ด้วยมือถือ", "เปิด Microsoft Authenticator › + › บัญชีอื่น (Google, Facebook ฯลฯ) › สแกน QR แล้วใส่รหัสที่แอปแสดง",
      async (code) => showCodes(await auth.mfaReenrollConfirm(code)));
    const form = body.querySelector("form");
    form?.insertBefore(h("code", { class: "mfa-key", "data-key": "" }, e.secret_b32.replace(/(.{4})(?=.)/g, "$1 ")), form.children[2] ?? null);
    form?.insertBefore(qr, form.querySelector(".mfa-key"));
  }

  function showCodes(codes: string[]): void {
    body.replaceChildren(backupCodes(codes, () => void overview(), "เสร็จ"));
  }

  void overview();
  return dlg;
}
