/**
 * Sign-in and forced password change. Full-screen: a living isometric HQ on the left (login-stage.ts,
 * decoration only — nothing from the server is shown before sign-in) and a glass card on the right.
 * The card greets by time of day, can reveal the password, warns about Caps Lock, can remember the
 * user name (never the password), shakes on a wrong password and plays a short exit on success.
 */
import { auth, isMfaStep, type MfaStep, type User } from "../api/auth";
import { BRAND } from "../lib/branding";
import { ApiError } from "../api/client";
import { th } from "../i18n/th";
import { h } from "../lib/dom";
import { toggleTheme } from "../lib/theme";
import { brand } from "./brand";
import { icon } from "./kit";
import type { IconName } from "./kit/icon";
import { createLoginStage } from "./login-stage";
import { mfaCodeForm, mfaSetupForm } from "./mfa-step";

const REMEMBER_KEY = "itops.login.user";

export function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : "เกิดข้อผิดพลาดที่ไม่คาดคิด";
}

/** "สวัสดีตอนเช้า" … by the hour in Bangkok */
export function greeting(now = new Date()): string {
  const hr = Number(now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Bangkok" })) % 24;
  if (hr >= 5 && hr < 12) return "สวัสดีตอนเช้า";
  if (hr >= 12 && hr < 17) return "สวัสดีตอนบ่าย";
  if (hr >= 17 && hr < 21) return "สวัสดีตอนเย็น";
  return "สวัสดีตอนค่ำ";
}

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const store = {
  get: () => { try { return localStorage.getItem(REMEMBER_KEY); } catch { return null; } },
  set: (v: string | null) => { try { if (v) localStorage.setItem(REMEMBER_KEY, v); else localStorage.removeItem(REMEMBER_KEY); } catch { /* private mode */ } },
};

const thaiClock = (d: Date) => d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", weekday: "long", day: "numeric", month: "long", year: "numeric",
  hour: "2-digit", minute: "2-digit" });

const FEATURES: [IconName, string, string][] = [
  ["layers", "ผัง 3D ทุกชั้น", "เห็นตำแหน่งอุปกรณ์จริงในตึก"],
  ["bell", "รู้ทันทีเมื่อขัดข้อง", "ตรวจสถานะและแจ้งเตือนอัตโนมัติ"],
  ["history", "ย้อนได้ทุกการเปลี่ยนแปลง", "ใคร ทำอะไร เมื่อไร"],
];

/** the page: living stage + card; returns the card to animate */
function page(cardChildren: Node[]): { el: HTMLElement; card: HTMLElement; stopStage(): void } {
  const stage = createLoginStage();
  const clock = h("span", { class: "lg-clock" }, thaiClock(new Date()));
  const tick = window.setInterval(() => {
    if (!clock.isConnected) { window.clearInterval(tick); return; }
    clock.textContent = thaiClock(new Date());
  }, 15_000);

  const story = h("div", { class: "lg-story" },
    h("span", { class: "lg-eyebrow" }, h("i", { class: "lg-live", "aria-hidden": "true" }), "IT Operations Center · สำนักงานใหญ่"),
    h("p", { class: "lg-headline" }, "ทุกอุปกรณ์ ทุกชั้น", h("br"), h("span", {}, "เห็นครบในที่เดียว")),
    h("p", { class: "lg-sub" }, "ระบบดูแลอุปกรณ์ IT — ผังจริง สถานะจริง ประวัติครบ"),
    h("ul", { class: "lg-features" }, ...FEATURES.map(([ic, title, body]) =>
      h("li", {}, h("span", { class: "lg-fi" }, icon(ic, { size: 18 })), h("span", {}, h("b", {}, title), h("small", {}, body))))),
    clock);

  const stageEl = h("div", { class: "lg-stage", "aria-hidden": "true" }, stage.el);
  const card = h("section", { class: "lg-card" }, h("div", { class: "lg-card-in" }, brand("lg"), ...cardChildren));
  // a soft light that follows the pointer across the card
  card.addEventListener("pointermove", (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${e.clientX - r.left}px`);
    card.style.setProperty("--my", `${e.clientY - r.top}px`);
  });

  const themeBtn = h("button", { type: "button", class: "lg-theme", "aria-label": "สลับโหมดสว่าง/มืด", title: "สลับโหมดสว่าง/มืด" });
  const paintTheme = () => themeBtn.replaceChildren(icon(document.documentElement.dataset["theme"] === "light" ? "moon" : "sun", { size: 18 }));
  paintTheme();
  themeBtn.addEventListener("click", () => {
    const r = themeBtn.getBoundingClientRect();
    toggleTheme({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, paintTheme);
  });

  const el = h("main", { class: "lg" },
    stageEl,
    h("div", { class: "lg-scrim", "aria-hidden": "true" }),
    h("div", { class: "lg-grid" }, h("div", { class: "lg-left" }, story), h("div", { class: "lg-right" }, card)),
    themeBtn,
    h("footer", { class: "lg-foot" }, icon("shield", { size: 14 }), `ระบบภายในองค์กร · ทุกการเข้าใช้ถูกบันทึกไว้ · © ${BRAND.company}`));
  // keep the building in the free space between the text and the card, re-measured on resize
  const fit = () => {
    const s = stageEl.getBoundingClientRect(), b = card.getBoundingClientRect();
    // the right edge of the text itself (a headline can be wider than its column)
    const right = Math.max(...[story, ...story.querySelectorAll<HTMLElement>("*")].map((x) => x.getBoundingClientRect().right));
    const a = { right };
    if (!s.width) return stage.setFrame(null);
    stage.setFrame({ x0: a.right - s.left + 16, x1: b.left - s.left - 16, behind: b.left + b.width / 2 - s.left });
  };
  if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(el);
  window.setTimeout(fit, 0); // once laid out (the ResizeObserver keeps it right after that)
  return { el, card, stopStage: () => stage.dispose() };
}

function field(o: { name: string; label: string; type: string; autocomplete: string; icon: IconName; value?: string | undefined; extra?: Node }): HTMLElement {
  const id = `lg-${o.name}`;
  const input = h("input", { id, name: o.name, type: o.type, autocomplete: o.autocomplete, required: true, spellcheck: "false",
    autocapitalize: "off", value: o.value });
  return h("div", { class: "lg-field" },
    h("label", { for: id }, o.label),
    h("div", { class: "lg-input" }, h("span", { class: "lg-ic", "aria-hidden": "true" }, icon(o.icon, { size: 18 })), input, o.extra ?? null));
}

/** The eye button that shows the typed password (and hides it again) in every input given. */
function revealButton(inputs: () => HTMLInputElement[]): HTMLButtonElement {
  const b = h("button", { type: "button", class: "lg-reveal", "data-act": "reveal", "aria-pressed": "false", "aria-label": "แสดงรหัสผ่าน" },
    icon("eye", { size: 18 })) as HTMLButtonElement;
  b.addEventListener("click", () => {
    const show = b.getAttribute("aria-pressed") !== "true";
    for (const i of inputs()) i.type = show ? "text" : "password";
    b.setAttribute("aria-pressed", String(show));
    b.setAttribute("aria-label", show ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน");
    b.replaceChildren(icon(show ? "eye-off" : "eye", { size: 18 }));
    inputs()[0]?.focus();
  });
  return b;
}

/** the exit animation lasts 380 ms; the app never waits longer than this for it */
const EXIT_MAX_MS = 600;

/** UX.56: the password typed at a sign-in that must change it, so the change form does not ask for it again.
 *  Memory only (never storage, URL, history or a message); taken once by changePasswordView, reset by every login view. */
let held: string | null = null;

export function loginView(onDone: (u: User) => void): HTMLElement {
  held = null;
  const remembered = store.get();
  const msg = h("p", { class: "lg-err", role: "alert" });
  const caps = h("p", { class: "lg-caps", "data-caps": "", hidden: true }, icon("alert", { size: 14 }), "Caps Lock เปิดอยู่");
  const reveal = revealButton(() => [pw]);
  const label = h("span", { class: "lg-btn-label" }, th.login.submit);
  const btn = h("button", { class: "lg-submit", type: "submit" }, h("span", { class: "lg-spin", "aria-hidden": "true" }), label,
    h("span", { class: "lg-arrow", "aria-hidden": "true" }, icon("arrow-right", { size: 18 })));
  // Microsoft's sign-in (Entra ID); hidden unless the server has it switched on
  const sso = h("a", { class: "lg-sso", href: "/api/v1/auth/oidc/start", "data-act": "sso", hidden: true },
    icon("building", { size: 18 }), "เข้าระบบด้วยบัญชีบริษัท (Microsoft)");
  const remember = h("input", { type: "checkbox", name: "remember", id: "lg-remember", checked: !!remembered });

  const form = h("form", { id: "login", novalidate: true },
    h("div", { class: "lg-hello" }, h("p", { class: "lg-greet" }, greeting()), h("h1", {}, th.login.title),
      h("p", { class: "lg-lead" }, "ใช้บัญชีของแผนก IT เพื่อดูแลอุปกรณ์ทุกชั้น")),
    field({ name: "username", label: th.login.username, type: "text", autocomplete: "username", icon: "user", value: remembered ?? undefined }),
    field({ name: "password", label: th.login.password, type: "password", autocomplete: "current-password", icon: "lock", extra: reveal }),
    caps,
    h("label", { class: "lg-check", for: "lg-remember" }, remember, h("span", {}, "จำชื่อผู้ใช้ในเครื่องนี้")),
    msg, btn, sso, h("p", { class: "lg-forgot" }, "ลืมรหัสผ่าน? ติดต่อแผนก IT"));

  const { el, card, stopStage } = page([form]);
  if (new URLSearchParams(location.search).get("sso") === "denied") {
    msg.textContent = "เข้าระบบด้วยบัญชีบริษัทไม่สำเร็จ หรือบัญชีนี้ยังไม่ได้เปิดให้ใช้บัญชีบริษัท ติดต่อ Admin";
    history.replaceState(null, "", location.pathname);
  }
  void auth.sso().then((r) => { sso.hidden = !r.enabled; }).catch(() => undefined);
  const user = form.elements.namedItem("username") as HTMLInputElement;
  const pw = form.elements.namedItem("password") as HTMLInputElement;
  queueMicrotask(() => (remembered ? pw : user).focus());

  const capsCheck = (e: KeyboardEvent) => { caps.hidden = !e.getModifierState?.("CapsLock"); };
  pw.addEventListener("keyup", capsCheck);
  pw.addEventListener("keydown", capsCheck);
  pw.addEventListener("blur", () => { caps.hidden = true; });

  const shake = () => { card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake"); };

  /** the second step takes the password form's place in the card; "back" puts it back */
  function second(step: MfaStep): void {
    const back = () => { next.replaceWith(form); pw.value = ""; msg.textContent = ""; pw.focus(); };
    const next = (step.status === "mfa_required" ? mfaCodeForm : mfaSetupForm)({ step, onDone: finish, onBack: back, onFail: shake });
    form.replaceWith(next);
  }

  function finish(u: User): void {
    // everything costly stops now — the backdrop's frames, the blur over it and the looping animations — so the
    // graphics process is free for the app's 3D view; on software graphics they held it up for seconds
    stopStage();
    el.classList.add("lg-leaving");
    // exit: the card lifts away while the building leans in; skipped with reduced motion or no Web Animations.
    // The app comes in when the exit ends, and never later than EXIT_MAX_MS whatever the animation does.
    let entered = false;
    // the app opens at the top: a phone scrolled down to the button would keep that offset and cut off the header
    const enter = () => { if (!entered) { entered = true; window.scrollTo(0, 0); held = u.must_change_password ? pw.value : null; pw.value = ""; onDone(u); } };
    if (reduceMotion() || typeof card.animate !== "function") enter();
    else {
      el.classList.add("lg-done");
      window.setTimeout(enter, EXIT_MAX_MS);
      card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-12px) scale(0.97)" }],
        { duration: 380, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" }).finished.then(enter, enter);
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    card.classList.remove("shake");
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    label.textContent = th.login.busy;
    try {
      const r = await auth.login(user.value, pw.value);
      store.set(remember.checked ? user.value.trim().toLowerCase() : null);
      if (isMfaStep(r)) second(r);
      else finish(r);
    } catch (err) {
      msg.textContent = errorText(err);
      pw.value = "";
      void card.offsetWidth; // restart the shake
      card.classList.add("shake");
      pw.focus();
    } finally {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      label.textContent = th.login.submit;
    }
  });
  return el;
}

/** asks for the current password only when no sign-in just handed it over (a reload, or after a failed try) — UX.56 */
export function changePasswordView(user: User, onDone: () => void): HTMLElement {
  let current = held;
  held = null;
  const msg = h("p", { class: "lg-err", role: "alert" });
  const reveal = revealButton(() => [...form.querySelectorAll<HTMLInputElement>("[name=next], [name=confirm]")]);
  const pw = (name: string, label: string, ac: string, extra?: Node) =>
    field({ name, label, type: "password", autocomplete: ac, icon: "lock", ...(extra ? { extra } : {}) });
  const nextField = pw("next", th.changePw.next, "new-password", reveal);
  const form = h("form", { id: "change-password", novalidate: true },
    h("div", { class: "lg-hello" }, h("p", { class: "lg-greet" }, `${greeting()} · ${user.display_name}`), h("h1", {}, th.changePw.title),
      h("p", { class: "lg-lead" }, th.changePw.lead + " · " + user.username)),
    current === null ? pw("current", th.changePw.current, "current-password") : null,
    nextField,
    pw("confirm", th.changePw.confirm, "new-password"),
    msg, h("button", { class: "lg-submit", type: "submit" }, h("span", { class: "lg-btn-label" }, th.changePw.submit)));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const next = String(f.get("next") ?? "");
    if (next !== String(f.get("confirm") ?? "")) {
      msg.textContent = th.changePw.mismatch;
      return;
    }
    const typed = current;
    current = null; // used for one call only, whatever its result
    try {
      await auth.changePassword(typed ?? String(f.get("current") ?? ""), next);
      onDone();
    } catch (err) {
      msg.textContent = errorText(err);
      if (typed !== null) nextField.before(pw("current", th.changePw.current, "current-password"));
    }
  });
  return page([form]).el;
}
