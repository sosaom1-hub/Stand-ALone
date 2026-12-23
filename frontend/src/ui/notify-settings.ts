/**
 * "ส่งแจ้งเตือนทางอีเมล / Teams / Discord" (Phase 8, §22, Admin): who sends alert mail, who gets it, down only or
 * warnings too, whether a recovery is mailed — plus a test and the latest sends with their status in words. The mail
 * server's account and password are not here (backend/.env); this says plainly when they are missing. Teams and
 * Discord: the webhook address goes in a password field and never comes back (only its last four characters); left
 * empty, the saved one stays.
 */
import { errText } from "../api/client";
import { type Channel, type Hook, type Mail, type MailStatus, type NotifyState, type SiteRecipients, notifyApi } from "../api/notify";
import { h } from "../lib/dom";
import { byWhen } from "../lib/format";
import { button, icon } from "./kit";
import "../styles/notify.css";

const STATUS: Record<MailStatus, string> = { pending: "รอส่ง", sent: "ส่งแล้ว", failed: "ส่งไม่สำเร็จ", expired: "เลิกส่ง (เกิน 1 ชม.)" };
const EVENT: Record<Mail["event"], string> = { opened: "แจ้งปัญหา", resolved: "กลับมาปกติ", test: "ทดสอบ" };
export const CHANNEL: Record<Channel, string> = { email: "อีเมล", teams: "Teams", discord: "Discord" };

interface HookText { legend: string; on: string; steps: string[]; field: string; placeholder: string; test: string; remove: string }
const HOOKS: Record<Hook, HookText> = {
  teams: { legend: "Microsoft Teams", on: "ส่งเข้า channel ของ Teams ด้วย (กฎเดียวกับอีเมล)",
    steps: ["ใน Teams เปิด channel ที่ต้องการ › ••• › Workflows", "เลือก \"Post to a channel when a webhook request is received\" แล้วกดสร้าง",
      "คัดลอกที่อยู่ที่ได้มาวางด้านล่าง แล้วกดบันทึก"],
    field: "ที่อยู่ Workflow (เก็บแบบเข้ารหัส)", placeholder: "https://….logic.azure.com/workflows/…",
    test: "ส่งทดสอบเข้า Teams", remove: "ลบที่อยู่ Teams" },
  discord: { legend: "Discord", on: "ส่งเข้า channel ของ Discord ด้วย (กฎเดียวกับอีเมล)",
    steps: ["ใน Discord: Server Settings › Integrations › Webhooks › New Webhook", "เลือก channel ที่จะให้แจ้งเตือน แล้วกด Copy Webhook URL",
      "วางที่อยู่ด้านล่าง แล้วกดบันทึก"],
    field: "Webhook URL (เก็บแบบเข้ารหัส)", placeholder: "https://discord.com/api/webhooks/…",
    test: "ส่งทดสอบเข้า Discord", remove: "ลบ Webhook ของ Discord" },
};

/** a webhook channel's box: on/off, the address (in only), its last four characters, a test, remove on a second click */
function hookBox(k: Hook, act: { test: () => void; remove: () => void }) {
  const t = HOOKS[k];
  const on = h("input", { type: "checkbox", name: `${k}_enabled` });
  const url = h("input", { name: `${k}_url`, type: "password", autocomplete: "off", spellcheck: "false", placeholder: t.placeholder });
  const hint = h("small", { class: "ns-hint", [`data-${k}-hint`]: "" });
  const test = button({ label: t.test, icon: "bell", size: "sm", variant: "secondary", onClick: act.test });
  test.dataset["act"] = `${k}-test`;
  let armed = false;
  const remove = button({ label: t.remove, size: "sm", variant: "ghost", onClick: () => {
    if (!armed) { armed = true; const l = remove.querySelector(".k-btn-label"); if (l) l.textContent = "ยืนยันลบ?"; remove.dataset["variant"] = "danger"; return; }
    act.remove();
  } });
  remove.dataset["act"] = `${k}-remove`;
  const el = h("fieldset", { class: `ns-hook ns-${k}` }, h("legend", {}, t.legend),
    h("label", { class: "ns-switch" }, on, t.on),
    h("ol", { class: "ns-steps" }, ...t.steps.map((x) => h("li", {}, x))),
    h("label", { class: "fld" }, t.field, url), hint,
    h("div", { class: "row" }, test, remove));
  return {
    el, test,
    paint(enabled: boolean, last: string | null | undefined): void {
      on.checked = enabled;
      url.value = "";
      hint.textContent = last ? `ตั้งไว้แล้ว ••••${last} · เว้นช่องว่าง = ใช้ที่อยู่เดิม` : "ยังไม่ได้ใส่ที่อยู่";
      test.disabled = !last;
      remove.hidden = !last;
      armed = false;
      const l = remove.querySelector(".k-btn-label"); if (l) l.textContent = t.remove;
      delete remove.dataset["variant"];
    },
    /** what goes in the save: on/off, and the address only when one was typed */
    value: (): Record<string, boolean | string> => {
      const u = url.value.trim();
      return { [`${k}_enabled`]: on.checked, ...(u ? { [`${k}_url`]: u } : {}) };
    },
  };
}

export function createNotifySettings() {
  let state: NotifyState | null = null;
  const err = h("p", { class: "err", role: "alert" });
  const ok = h("p", { class: "ns-ok", role: "status" });
  const smtp = h("p", { class: "ns-smtp", "data-smtp": "" });
  const enabled = h("input", { type: "checkbox", name: "enabled" });
  const sender = h("input", { name: "sender", type: "email", autocomplete: "off", spellcheck: "false", required: true });
  const recipients = h("textarea", { name: "recipients", rows: "3", spellcheck: "false",
    placeholder: "อีเมลละบรรทัด (หรือคั่นด้วยจุลภาค)" });
  const sev = (v: "down" | "warn", label: string) =>
    h("label", { class: "ns-radio" }, h("input", { type: "radio", name: "min_severity", value: v }), label);
  const onResolve = h("input", { type: "checkbox", name: "on_resolve" });
  const save = h("button", { type: "submit", class: "k-btn", "data-variant": "primary", "data-size": "sm" }, "บันทึก");
  const test = button({ label: "ส่งอีเมลทดสอบ", icon: "bell", size: "sm", variant: "secondary", onClick: () => void sendTest() });
  test.dataset["act"] = "test";
  const log = h("ul", { class: "ns-log", "aria-label": "การแจ้งเตือนที่ส่งล่าสุด" });
  // Microsoft Teams and Discord
  const teams = hookBox("teams", { test: () => void sendTest("teams"), remove: () => void saveWith({ teams_enabled: false, teams_url: "" }) });
  const discord = hookBox("discord", { test: () => void sendTest("discord"), remove: () => void saveWith({ discord_enabled: false, discord_url: "" }) });
  const form = h("form", { class: "ns-form" },
    h("label", { class: "ns-switch" }, enabled, "ส่งแจ้งเตือนทางอีเมล"),
    h("label", { class: "fld" }, "ผู้ส่ง (From)", sender),
    h("label", { class: "fld" }, "ผู้รับ", recipients),
    h("fieldset", { class: "ns-sev" }, h("legend", {}, "ส่งเมื่อ"), sev("down", "อุปกรณ์ล่มเท่านั้น"), sev("warn", "ล่ม และตอบช้า (เตือน)")),
    h("label", { class: "ns-check" }, onResolve, "ส่งอีกฉบับเมื่ออุปกรณ์กลับมาปกติ"),
    smtp, teams.el, discord.el, err, ok, h("div", { class: "row" }, save, test));
  // a site's own recipients (its devices' alerts, its MA reminders); empty = the ones above
  const perSite = h("fieldset", { class: "ns-sites", hidden: true }, h("legend", {}, "ผู้รับต่อไซต์ (ว่าง = ใช้ผู้รับด้านบน)"));

  function paintSites(list: SiteRecipients[]): void {
    perSite.hidden = list.length < 2;
    perSite.replaceChildren(perSite.firstChild ?? "", ...list.map((x) => {
      const to = h("input", { name: `site_${x.site_id}`, class: "k-control", spellcheck: "false", value: x.recipients.join(", "),
        placeholder: "อีเมล คั่นด้วยจุลภาค", "aria-label": `ผู้รับของ ${x.name}` }) as HTMLInputElement;
      const keep = button({ label: "บันทึก", size: "sm", variant: "secondary", onClick: async () => {
        err.textContent = ""; ok.textContent = "";
        try {
          const r = await notifyApi.saveSite(x.site_id, to.value.split(/[\n,;]+/).map((v) => v.trim()).filter(Boolean));
          to.value = r.recipients.join(", ");
          ok.textContent = r.recipients.length ? `บันทึกผู้รับของ ${x.name} แล้ว` : `${x.name} ใช้ผู้รับด้านบน`;
        } catch (e) { err.textContent = errText(e, "บันทึกผู้รับของไซต์ไม่ได้"); }
      } });
      keep.dataset["act"] = "save-site";
      return h("div", { class: "ns-site", "data-site": x.site_id }, h("span", {}, x.name), to, keep);
    }));
  }

  function paint(s: NotifyState): void {
    state = s;
    enabled.checked = s.settings.enabled;
    sender.value = s.settings.sender;
    recipients.value = s.settings.recipients.join("\n");
    for (const r of form.querySelectorAll<HTMLInputElement>("input[name=min_severity]")) r.checked = r.value === s.settings.min_severity;
    onResolve.checked = s.settings.on_resolve;
    paintSites(s.sites ?? []);
    teams.paint(!!s.settings.teams_enabled, s.settings.teams_url_hint);
    discord.paint(!!s.settings.discord_enabled, s.settings.discord_url_hint);
    smtp.dataset["ok"] = String(s.smtp.configured);
    smtp.replaceChildren(icon(s.smtp.configured ? "check" : "alert", { size: 14 }), s.smtp.configured
      ? `ส่งผ่าน ${s.smtp.host} ด้วยบัญชี ${s.smtp.user || "(ไม่ login)"} — บัญชีนี้ต้องมีสิทธิ์ส่งในชื่อผู้ส่งด้านบน`
      : "ยังไม่ได้ตั้งค่า SMTP ใน backend/.env (SMTP_HOST, SMTP_USER, SMTP_PASSWORD) — อีเมลจะรอส่งจนกว่าจะตั้ง");
  }

  function paintLog(items: Mail[]): void {
    log.replaceChildren(...(items.length ? items.slice(0, 10).map((m) => h("li", { "data-mail": m.id, "data-status": m.status },
      h("b", {}, m.subject),
      h("small", {}, `${CHANNEL[m.channel ?? "email"]} · ${EVENT[m.event]} · ${STATUS[m.status]} · ${byWhen(null, m.sent_at ?? m.created_at)}`
        + (m.channel && m.channel !== "email" ? "" : ` · ถึง ${m.recipients.join(", ")}`)),
      m.last_error && m.status !== "sent" ? h("small", { class: "ns-error" }, m.last_error) : null))
      : [h("li", { class: "note" }, "ยังไม่มีอีเมลแจ้งเตือน")]));
  }

  async function load(): Promise<void> {
    err.textContent = "";
    try {
      const [s, l] = await Promise.all([notifyApi.get(), notifyApi.log()]);
      paint(s);
      paintLog(l);
    } catch (e) { err.textContent = errText(e, "โหลดการตั้งค่าไม่ได้"); }
  }

  async function saveWith(over: Record<string, boolean | string> = {}): Promise<void> {
    if (!state) return;
    err.textContent = ""; ok.textContent = "";
    const picked = form.querySelector<HTMLInputElement>("input[name=min_severity]:checked")?.value === "warn" ? "warn" : "down";
    try {
      paint(await notifyApi.save({ version: state.settings.version, enabled: enabled.checked, sender: sender.value.trim(),
        recipients: recipients.value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean), min_severity: picked,
        on_resolve: onResolve.checked, ...teams.value(), ...discord.value(), ...over }));
      ok.textContent = "บันทึกแล้ว";
    } catch (x) { err.textContent = errText(x, "บันทึกไม่สำเร็จ"); }
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); void saveWith(); });

  async function sendTest(channel: Channel = "email"): Promise<void> {
    err.textContent = ""; ok.textContent = "";
    const b = channel === "teams" ? teams.test : channel === "discord" ? discord.test : test;
    b.setLoading(true);
    try {
      const m = await notifyApi.test(channel);
      ok.textContent = channel !== "email" ? `ส่งข้อความทดสอบเข้า ${CHANNEL[channel]} แล้ว — ดูใน channel และสถานะด้านล่างในอีกไม่กี่วินาที`
        : `ส่งอีเมลทดสอบถึง ${m.recipients.join(", ")} แล้ว — ดูสถานะด้านล่างในอีกไม่กี่วินาที`;
      paintLog(await notifyApi.log());
    } catch (e) { err.textContent = errText(e, "ส่งทดสอบไม่ได้"); } finally { b.setLoading(false); }
  }

  const el = h("details", { class: "notify-box" },
    h("summary", {}, icon("bell", { size: 14 }), " ส่งแจ้งเตือนทางอีเมล / Teams / Discord (Admin)"),
    form, perSite, h("p", { class: "ns-h" }, "ส่งล่าสุด"), log);
  el.addEventListener("toggle", () => { if (el.open && !state) void load(); });
  return { el, load };
}
