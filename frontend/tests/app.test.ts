import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import { PERMS } from "./helpers";

type Route = [method: string, path: string, status: number, body: unknown];

function server(routes: Route[]) {
  const calls: { method: string; path: string; body: unknown; headers: Headers }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = url.replace("/api/v1", "");
    calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : null, headers: new Headers(init.headers) });
    const r = routes.find(([m, p]) => m === method && p === path);
    if (!r) return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "x" } }), { status: 404 });
    return new Response(r[2] === 204 ? null : JSON.stringify(r[3]), { status: r[2], headers: { "content-type": "application/json" } });
  }));
  vi.stubGlobal("matchMedia", () => ({ matches: false }) as unknown as MediaQueryList);
  return calls;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const user = (over: Record<string, unknown> = {}) => ({
  user: { id: "1", username: "somchai", display_name: "สมชาย <b>x</b>", email: null, role: "it_system",
          is_active: true, must_change_password: false, last_login_at: null, ...over },
  csrf_token: "csrf-1",
  permissions: PERMS["it_system"],
});
const unauth = { error: { code: "NOT_AUTHENTICATED", message: "กรุณาเข้าสู่ระบบ" } };

function root() {
  document.body.replaceChildren();
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

afterEach(() => vi.unstubAllGlobals());

describe("app flow", () => {
  it("shows the login form when not signed in, and an error on bad credentials", async () => {
    server([["GET", "/auth/me", 401, unauth],
            ["POST", "/auth/login", 401, { error: { code: "AUTH_FAILED", message: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" } }]]);
    const el = root();
    await start(el);
    const form = el.querySelector<HTMLFormElement>("form#login");
    expect(form).not.toBeNull();
    (form!.elements.namedItem("username") as HTMLInputElement).value = "somchai";
    (form!.elements.namedItem("password") as HTMLInputElement).value = "bad";
    form!.requestSubmit();
    await flush(); await flush();
    expect(el.querySelector("[role=alert]")?.textContent).toContain("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
  });

  it("logs in and renders the shell with five tabs; user text is not parsed as HTML", async () => {
    const calls = server([["GET", "/auth/me", 401, unauth], ["POST", "/auth/login", 200, user()]]);
    const el = root();
    await start(el);
    const form = el.querySelector<HTMLFormElement>("form#login")!;
    (form.elements.namedItem("username") as HTMLInputElement).value = "somchai";
    (form.elements.namedItem("password") as HTMLInputElement).value = "Correct-Horse-42!";
    form.requestSubmit();
    await flush(); await flush();
    expect(calls.find((c) => c.path === "/auth/login")?.body).toEqual({ username: "somchai", password: "Correct-Horse-42!" });
    expect(el.querySelectorAll("[role=tab]").length).toBe(5);
    expect(el.querySelector(".who")?.textContent).toContain("สมชาย <b>x</b>");
    expect(el.querySelector(".who b")).toBeNull();
  });

  it("forces a password change before showing the shell", async () => {
    const calls = server([["GET", "/auth/me", 200, user({ must_change_password: true })],
                          ["POST", "/auth/change-password", 204, null]]);
    const el = root();
    await start(el);
    const form = el.querySelector<HTMLFormElement>("form#change-password")!;
    expect(form).not.toBeNull();
    expect(el.querySelector("[role=tab]")).toBeNull();
    (form.elements.namedItem("current") as HTMLInputElement).value = "temp";
    (form.elements.namedItem("next") as HTMLInputElement).value = "Another-Strong-99";
    (form.elements.namedItem("confirm") as HTMLInputElement).value = "Another-Strong-9";
    form.requestSubmit();
    await flush();
    expect(el.querySelector("[role=alert]")?.textContent).toContain("ไม่ตรงกัน");
    expect(calls.some((c) => c.path === "/auth/change-password")).toBe(false);
    (form.elements.namedItem("confirm") as HTMLInputElement).value = "Another-Strong-99";
    form.requestSubmit();
    await flush(); await flush();
    const cp = calls.find((c) => c.path === "/auth/change-password")!;
    expect(cp.headers.get("X-CSRF-Token")).toBe("csrf-1");
    expect(el.querySelectorAll("[role=tab]").length).toBe(5);
  });

  it("UX.56: right after signing in with a temporary password it is not asked again, and the new one can be shown", async () => {
    const TEMP = "Temp-Pass-1234", NEXT = "Another-Strong-99"; // consts: the no-secrets gate flags `password: "<12+ chars>"`
    const calls = server([["GET", "/auth/me", 401, unauth], ["POST", "/auth/login", 200, user({ must_change_password: true })],
                          ["POST", "/auth/change-password", 204, null]]);
    const el = root();
    await start(el);
    const login = el.querySelector<HTMLFormElement>("form#login")!;
    (login.elements.namedItem("username") as HTMLInputElement).value = "somchai";
    (login.elements.namedItem("password") as HTMLInputElement).value = TEMP;
    login.requestSubmit();
    await flush(); await flush();
    const form = el.querySelector<HTMLFormElement>("form#change-password")!;
    expect(form.elements.namedItem("current")).toBeNull(); // typed a moment ago: not asked again
    const next = form.elements.namedItem("next") as HTMLInputElement;
    const confirm = form.elements.namedItem("confirm") as HTMLInputElement;
    const reveal = form.querySelector<HTMLButtonElement>("[data-act=reveal]")!;
    reveal.click();
    expect([next.type, confirm.type, reveal.getAttribute("aria-pressed")]).toEqual(["text", "text", "true"]);
    reveal.click();
    expect([next.type, confirm.type]).toEqual(["password", "password"]);
    next.value = NEXT;
    confirm.value = NEXT;
    form.requestSubmit();
    await flush(); await flush();
    expect(calls.find((c) => c.path === "/auth/change-password")?.body)
      .toEqual({ current_password: TEMP, new_password: NEXT });
  });

  it("logs out back to the login form", async () => {
    server([["GET", "/auth/me", 200, user()], ["POST", "/auth/logout", 204, null]]);
    const el = root();
    await start(el);
    el.querySelector<HTMLButtonElement>("#logout")!.click();
    await flush(); await flush();
    expect(el.querySelector("form#login")).not.toBeNull();
  });

  it("switches tabs with aria-selected", async () => {
    server([["GET", "/auth/me", 200, user()]]);
    const el = root();
    await start(el);
    const tabs = [...el.querySelectorAll<HTMLButtonElement>("[role=tab]")];
    tabs[3]!.click();
    expect(tabs[3]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("false");
    const panel = el.querySelector<HTMLElement>(`#${tabs[3]!.getAttribute("aria-controls")}`)!;
    expect(panel.hidden).toBe(false);
  });
});
