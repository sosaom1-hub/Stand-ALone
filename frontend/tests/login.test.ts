import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "../src/api/auth";
import { changePasswordView, greeting, loginView } from "../src/ui/login";
import { flush, server } from "./helpers";

const ok = { user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role: "it_system", is_active: true,
  must_change_password: false, last_login_at: null }, csrf_token: "x", permissions: [] };
const motion = (reduce: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduced-motion"), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);

beforeEach(() => { localStorage.clear(); motion(true); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); });

function mount(onDone = vi.fn()) {
  const el = loginView(onDone);
  document.body.append(el);
  const form = el.querySelector<HTMLFormElement>("form#login")!;
  const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
  return { el, form, field, onDone };
}

describe("greeting", () => {
  it("follows the time of day in Bangkok", () => {
    const at = (hh: number) => greeting(new Date(Date.UTC(2026, 10, 13, hh - 7, 0)));
    expect([at(6), at(13), at(18), at(22), at(2)]).toEqual(["สวัสดีตอนเช้า", "สวัสดีตอนบ่าย", "สวัสดีตอนเย็น", "สวัสดีตอนค่ำ", "สวัสดีตอนค่ำ"]);
  });
});

describe("login page", () => {
  it("keeps the form the app and e2e helpers rely on, with labelled fields", () => {
    const { form, field } = mount();
    expect(field("username").autocomplete).toBe("username");
    expect(field("password").type).toBe("password");
    expect(form.querySelector("button[type=submit]")).not.toBeNull();
    for (const n of ["username", "password"]) expect(form.querySelector(`label[for="${field(n).id}"]`)).not.toBeNull();
  });

  it("the moving backdrop is decoration only, hidden from screen readers", () => {
    const { el } = mount();
    const stage = el.querySelector<HTMLElement>(".lg-stage")!;
    expect(stage.getAttribute("aria-hidden")).toBe("true");
    expect(stage.querySelector("canvas")).not.toBeNull();
  });

  it("with reduced motion the backdrop draws once and never loops", () => {
    const raf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    mount();
    expect(raf).not.toHaveBeenCalled();
  });

  it("shows and hides the password", () => {
    const { el, field } = mount();
    const eye = el.querySelector<HTMLButtonElement>("[data-act=reveal]")!;
    eye.click();
    expect(field("password").type).toBe("text");
    expect(eye.getAttribute("aria-pressed")).toBe("true");
    eye.click();
    expect(field("password").type).toBe("password");
  });

  it("warns when Caps Lock is on", () => {
    const { el, field } = mount();
    const hint = el.querySelector<HTMLElement>("[data-caps]")!;
    expect(hint.hidden).toBe(true);
    const ev = new KeyboardEvent("keyup", { key: "A" });
    Object.defineProperty(ev, "getModifierState", { value: (k: string) => k === "CapsLock" });
    field("password").dispatchEvent(ev);
    expect(hint.hidden).toBe(false);
  });

  it("opens the app at the top of the page (a phone scrolled to the button would cut off the header)", async () => {
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    server([["POST", "/auth/login", 200, ok]]);
    const m = mount();
    m.field("username").value = "somchai";
    m.field("password").value = "Correct-Horse-42!";
    m.form.requestSubmit();
    await flush();
    expect(m.onDone).toHaveBeenCalled();
    expect(scroll).toHaveBeenCalledWith(0, 0);
    scroll.mockRestore();
  });

  it("remembers the user name (never the password) when asked", async () => {
    server([["POST", "/auth/login", 200, ok]]);
    const first = mount();
    first.field("username").value = "somchai";
    first.field("password").value = "Correct-Horse-42!";
    first.field("remember").checked = true;
    first.form.requestSubmit();
    await flush();
    expect(first.onDone).toHaveBeenCalled();
    expect(JSON.stringify({ ...localStorage })).not.toContain("Correct-Horse");
    document.body.replaceChildren();
    const again = mount();
    expect(again.field("username").value).toBe("somchai");
    expect(again.field("remember").checked).toBe(true);
  });

  it("on a wrong password: says why, clears the password, shakes the card", async () => {
    server([["POST", "/auth/login", 401, { error: { code: "AUTH_FAILED", message: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" } }]]);
    const { el, form, field } = mount();
    field("username").value = "somchai";
    field("password").value = "bad";
    form.requestSubmit();
    await flush();
    expect(el.querySelector("[role=alert]")?.textContent).toContain("ไม่ถูกต้อง");
    expect(field("password").value).toBe("");
    expect(el.querySelector(".lg-card")?.classList.contains("shake")).toBe(true);
  });

  it("the button shows progress while signing in", async () => {
    let release: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => { release = r; })));
    const { form, field } = mount();
    field("username").value = "a"; field("password").value = "b";
    form.requestSubmit();
    const btn = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    release(new Response(JSON.stringify(ok), { status: 200, headers: { "content-type": "application/json" } }));
    await flush();
  });
});

describe("after signing in the app starts at once (e2e flake since b7b96f0)", () => {
  it("stops the moving backdrop as soon as the password is accepted", async () => {
    motion(false);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    server([["POST", "/auth/login", 200, ok]]);
    const { form, field, el } = mount();
    const card = el.querySelector<HTMLElement>(".lg-card") ?? form;
    card.animate = vi.fn(() => ({ finished: new Promise(() => {}) }) as unknown as Animation);
    field("username").value = "somchai";
    field("password").value = "pw";
    form.requestSubmit();
    await flush(5);
    expect(el.classList.contains("lg-leaving")).toBe(true); // blur and looping animations off from here
    const before = frames.length;
    for (const cb of frames.splice(0)) cb(performance.now()); // the loop's next frame after sign-in
    expect(frames.length).toBe(0); // it did not ask for another: stopped
    expect(before).toBeGreaterThan(0);
  });

  it("goes on into the app even if the exit animation never reports finished", async () => {
    motion(false);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    server([["POST", "/auth/login", 200, ok]]);
    const { form, field, el, onDone } = mount();
    for (const c of el.querySelectorAll<HTMLElement>("*")) {
      c.animate = vi.fn(() => ({ finished: new Promise(() => {}) }) as unknown as Animation);
    }
    field("username").value = "somchai";
    field("password").value = "pw";
    form.requestSubmit();
    await flush(5);
    expect(onDone).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 700)); // the exit takes 380 ms; the app may not wait longer than 600
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe("เข้าระบบด้วยบัญชีบริษัท (SPEC §46)", () => {
  it("shows the company sign-in only when it is on", async () => {
    server([["GET", "/auth/sso", 200, { enabled: false }]]);
    let { el } = mount();
    await flush();
    expect(el.querySelector<HTMLAnchorElement>("[data-act=sso]")!.hidden).toBe(true);
    document.body.replaceChildren();
    server([["GET", "/auth/sso", 200, { enabled: true }]]);
    ({ el } = mount());
    await flush();
    const sso = el.querySelector<HTMLAnchorElement>("[data-act=sso]")!;
    expect(sso.hidden).toBe(false);
    expect(sso.getAttribute("href")).toBe("/api/v1/auth/oidc/start");
    expect(sso.textContent).toContain("บัญชีบริษัท");
  });

  it("says so when Microsoft's sign-in was not let in", async () => {
    history.replaceState(null, "", "/?sso=denied");
    server([["GET", "/auth/sso", 200, { enabled: true }]]);
    const { el } = mount();
    await flush();
    expect(el.querySelector(".lg-err")?.textContent).toContain("ติดต่อ Admin");
    history.replaceState(null, "", "/");
  });
});

describe("UX.56: the password typed at a sign-in that must change it", () => {
  const TEMP = "Temp-Pass-1234"; // a const: the no-secrets gate flags `password: "<12+ chars>"`
  const signIn = async (mustChange: boolean) => {
    server([["POST", "/auth/login", 200, { ...ok, user: { ...ok.user, must_change_password: mustChange } }]]);
    const m = mount();
    m.field("username").value = "somchai";
    m.field("password").value = TEMP;
    m.form.requestSubmit();
    await flush();
    expect(m.onDone).toHaveBeenCalled();
    m.el.remove();
  };
  const change = () => {
    const el = changePasswordView(ok.user as User, vi.fn());
    document.body.append(el);
    return el.querySelector<HTMLFormElement>("form#change-password")!;
  };
  const asks = (f: HTMLFormElement) => f.elements.namedItem("current") !== null;

  it("is held only after a sign-in that must change it, and handed over once", async () => {
    await signIn(false);
    expect(asks(change())).toBe(true); // nothing held: the reload case asks
    await signIn(true);
    expect(asks(change())).toBe(false);
    expect(asks(change())).toBe(true); // already taken
  });

  it("is dropped by the next login view (log out, sign in again)", async () => {
    await signIn(true);
    mount();
    expect(asks(change())).toBe(true);
  });

  it("is never put in storage, the URL, history or the page", async () => {
    await signIn(true);
    change();
    const seen = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), location.href,
      JSON.stringify(history.state), document.body.textContent, ...[...document.querySelectorAll("input")].map((i) => i.value)].join("|");
    expect(seen).not.toContain(TEMP);
  });

  it("is used for one call only: after a failed change the form asks for the current password", async () => {
    await signIn(true);
    const calls = server([["POST", "/auth/change-password", 422, { error: { code: "VALIDATION", message: "รหัสผ่านสั้นเกินไป" } }]]);
    const f = change();
    const set = (n: string, v: string) => { (f.elements.namedItem(n) as HTMLInputElement).value = v; };
    set("next", "Another-Strong-99");
    set("confirm", "Another-Strong-99");
    f.requestSubmit();
    await flush();
    expect(calls[0]?.body).toMatchObject({ current_password: TEMP });
    expect(asks(f)).toBe(true);
    set("current", "typed");
    f.requestSubmit();
    await flush();
    expect(calls[1]?.body).toMatchObject({ current_password: "typed" });
  });
});
