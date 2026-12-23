import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loginView } from "../src/ui/login";
import { safeSvg } from "../src/ui/mfa-step";
import { flush, server } from "./helpers";

const ok = { user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role: "it_system", is_active: true,
  must_change_password: false, last_login_at: null }, csrf_token: "x", permissions: [] };
const STEP = { status: "mfa_required", challenge: "ch-1", expires_in: 300 };
const SETUP = { status: "mfa_setup_required", challenge: "ch-2", expires_in: 300 };
const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h1v1H0z" fill="#000"/></svg>';
const FAIL = { error: { code: "MFA_FAILED", message: "รหัสยืนยันไม่ถูกต้องหรือหมดเวลา" } };

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduced-motion"), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); });

async function passwordStep(routes: Parameters<typeof server>[0]) {
  const calls = server(routes);
  const onDone = vi.fn();
  const el = loginView(onDone);
  document.body.append(el);
  const form = el.querySelector<HTMLFormElement>("form#login")!;
  (form.elements.namedItem("username") as HTMLInputElement).value = "somchai";
  (form.elements.namedItem("password") as HTMLInputElement).value = "pw";
  form.requestSubmit();
  await flush(6);
  return { el, calls, onDone };
}
const typeCode = (input: HTMLInputElement, v: string) => { input.value = v; input.dispatchEvent(new Event("input")); };

describe("the second sign-in step (SPEC §19.7)", () => {
  it("asks for the 6-digit code with the right input hints, and signs in once 6 digits are there", async () => {
    const { el, calls, onDone } = await passwordStep([["POST", "/auth/login", 200, STEP], ["POST", "/auth/login/mfa", 200, ok]]);
    expect(onDone).not.toHaveBeenCalled();
    const code = el.querySelector<HTMLInputElement>("form#mfa input[name=code]")!;
    expect(code.inputMode).toBe("numeric");
    expect(code.autocomplete).toBe("one-time-code");
    expect(el.querySelector("form#mfa")?.textContent).toContain("Microsoft Authenticator");
    expect(el.querySelector("[data-countdown]")?.textContent).toContain("5:00");
    el.querySelector<HTMLInputElement>("form#mfa input[name=remember_device]")!.checked = true;
    typeCode(code, "12 34 5"); // spaces from a paste are dropped
    await flush(2);
    expect(calls.filter((c) => c.path === "/auth/login/mfa")).toHaveLength(0); // 5 digits: not yet
    typeCode(code, "123 456");
    await flush(6);
    expect(calls.find((c) => c.path === "/auth/login/mfa")?.body).toEqual({ challenge: "ch-1", code: "123456", remember_device: true });
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ username: "somchai" }));
  });

  it("a wrong code says so and clears the field", async () => {
    const { el, onDone } = await passwordStep([["POST", "/auth/login", 200, STEP], ["POST", "/auth/login/mfa", 401, FAIL]]);
    const code = el.querySelector<HTMLInputElement>("form#mfa input[name=code]")!;
    typeCode(code, "000000");
    await flush(6);
    expect(el.querySelector("form#mfa .lg-err")?.textContent).toBe("รหัสยืนยันไม่ถูกต้องหรือหมดเวลา");
    expect(code.value).toBe("");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("can use a backup code instead, and go back to the password", async () => {
    const { el, calls, onDone } = await passwordStep([["POST", "/auth/login", 200, STEP], ["POST", "/auth/login/mfa", 200, ok]]);
    el.querySelector<HTMLButtonElement>("[data-act=use-backup]")!.click();
    const backup = el.querySelector<HTMLInputElement>("form#mfa input[name=backup_code]")!;
    backup.value = "abcd-efgh";
    el.querySelector<HTMLFormElement>("form#mfa")!.requestSubmit();
    await flush(6);
    expect(calls.find((c) => c.path === "/auth/login/mfa")?.body).toEqual({ challenge: "ch-1", backup_code: "abcd-efgh", remember_device: false });
    expect(onDone).toHaveBeenCalled();
  });

  it("goes back to the password form", async () => {
    const { el } = await passwordStep([["POST", "/auth/login", 200, STEP]]);
    el.querySelector<HTMLButtonElement>("[data-act=back]")!.click();
    expect(el.querySelector("form#login")).not.toBeNull();
    expect(el.querySelector("form#mfa")).toBeNull();
  });
});

describe("first 2FA set-up (SPEC §19.3)", () => {
  it("shows the QR and the key, confirms with a code, then shows the backup codes once before going in", async () => {
    const codes = Array.from({ length: 10 }, (_, i) => `aaa${i}-bbbb`);
    const { el, calls, onDone } = await passwordStep([["POST", "/auth/login", 200, SETUP],
      ["POST", "/auth/mfa/setup", 200, { secret_b32: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", otpauth_uri: "otpauth://totp/x", qr_svg: QR }],
      ["POST", "/auth/mfa/setup/confirm", 200, { backup_codes: codes, session: ok }]]);
    const setup = el.querySelector<HTMLElement>("form#mfa-setup")!;
    expect(setup.querySelector(".mfa-qr svg")).not.toBeNull();
    expect(setup.querySelector("[data-key]")?.textContent).toBe("ABCD EFGH IJKL MNOP QRST UVWX YZ23 4567");
    expect(setup.textContent).toContain("บัญชีอื่น");
    typeCode(setup.querySelector<HTMLInputElement>("input[name=code]")!, "654321");
    await flush(6);
    expect(calls.find((c) => c.path === "/auth/mfa/setup/confirm")?.body).toEqual({ challenge: "ch-2", code: "654321", remember_device: false });
    const list = el.querySelectorAll("[data-backup-codes] li");
    expect([...list].map((li) => li.textContent)).toEqual(codes);
    expect(onDone).not.toHaveBeenCalled(); // not before they say the codes are kept
    const go = el.querySelector<HTMLButtonElement>("[data-act=enter]")!;
    expect(go.disabled).toBe(true);
    const kept = el.querySelector<HTMLInputElement>("input[name=kept]")!;
    kept.checked = true;
    kept.dispatchEvent(new Event("change"));
    expect(go.disabled).toBe(false);
    go.click();
    await flush(2);
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ username: "somchai" }));
  });
});

describe("the QR from the server goes in as SVG shapes only", () => {
  it("keeps the drawing, drops anything active", () => {
    const svg = safeSvg(QR)!;
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.querySelector("path")?.getAttribute("d")).toBe("M0 0h1v1H0z");
    const bad = safeSvg('<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>x()</script><path d="M0 0" style="a" onclick="y()"/><foreignObject/></svg>')!;
    expect(bad.getAttribute("onload")).toBeNull();
    expect(bad.querySelector("script, foreignObject")).toBeNull();
    expect(bad.querySelector("path")?.getAttribute("onclick")).toBeNull();
    expect(bad.querySelector("path")?.getAttribute("style")).toBeNull();
    expect(safeSvg("<html><body>no</body></html>")).toBeNull();
  });

  it("scales to its box: a fixed-size QR without a viewBox would be cut to one corner, which no app can read", () => {
    const svg = safeSvg('<svg width="212" height="212" class="segno"><path d="M0 0h1v1H0z"/></svg>')!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 212 212");
    expect(svg.getAttribute("width")).toBeNull();
    expect(svg.getAttribute("height")).toBeNull();
    expect(safeSvg(QR)!.getAttribute("viewBox")).toBe("0 0 10 10");
  });
});
