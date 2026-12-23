import { afterEach, describe, expect, it, vi } from "vitest";
import { openAccountSecurity } from "../src/ui/account-security";
import { flush, server } from "./helpers";

const ON = { enabled_at: "2026-11-18T02:00:00Z", backup_codes_left: 8, trusted_devices: 2 };
const OFF = { enabled_at: null, backup_codes_left: 0, trusted_devices: 0 };
const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h1v1H0z"/></svg>';
const CODES = Array.from({ length: 10 }, (_, i) => `cccc-${i}ddd`);
const typeCode = (input: HTMLInputElement, v: string) => { input.value = v; input.dispatchEvent(new Event("input")); };

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

async function open(routes: Parameters<typeof server>[0]) {
  const calls = server(routes);
  const dlg = openAccountSecurity();
  await flush(4);
  return { dlg, calls };
}

describe("account › ความปลอดภัย (SPEC §19.3)", () => {
  it("is a labelled dialog that shows the 2FA state", async () => {
    const { dlg } = await open([["GET", "/auth/mfa", 200, ON]]);
    expect(dlg.tagName).toBe("DIALOG");
    expect(dlg.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dlg.textContent).toContain("เปิดใช้ยืนยัน 2 ขั้นแล้ว");
    expect(dlg.querySelector("[data-left]")?.textContent).toContain("8");
    expect(dlg.querySelector("[data-devices]")?.textContent).toContain("2");
  });

  it("new backup codes after a code from the app", async () => {
    const { dlg, calls } = await open([["GET", "/auth/mfa", 200, ON], ["POST", "/auth/mfa/backup-codes", 200, { backup_codes: CODES }]]);
    dlg.querySelector<HTMLButtonElement>('[data-act="new-codes"]')!.click();
    typeCode(dlg.querySelector<HTMLInputElement>("input[name=code]")!, "123456");
    await flush(6);
    expect(calls.find((c) => c.path === "/auth/mfa/backup-codes")?.body).toEqual({ code: "123456" });
    expect([...dlg.querySelectorAll("[data-backup-codes] li")].map((x) => x.textContent)).toEqual(CODES);
  });

  it("a new phone: proof, QR, confirm, then the new backup codes", async () => {
    const { dlg, calls } = await open([["GET", "/auth/mfa", 200, ON],
      ["POST", "/auth/mfa/reenroll", 200, { secret_b32: "ABCDEFGHIJKLMNOP", otpauth_uri: "x", qr_svg: QR }],
      ["POST", "/auth/mfa/reenroll/confirm", 200, { backup_codes: CODES }]]);
    dlg.querySelector<HTMLButtonElement>('[data-act="new-phone"]')!.click();
    typeCode(dlg.querySelector<HTMLInputElement>("input[name=code]")!, "111111");
    await flush(6);
    expect(calls.find((c) => c.path === "/auth/mfa/reenroll")?.body).toEqual({ code: "111111" });
    expect(dlg.querySelector(".mfa-qr svg")).not.toBeNull();
    expect(dlg.querySelector("[data-key]")?.textContent).toBe("ABCD EFGH IJKL MNOP");
    typeCode(dlg.querySelector<HTMLInputElement>("input[name=code]")!, "222222");
    await flush(6);
    expect(calls.find((c) => c.path === "/auth/mfa/reenroll/confirm")?.body).toEqual({ code: "222222" });
    expect(dlg.querySelectorAll("[data-backup-codes] li")).toHaveLength(10);
  });

  it("turns 2FA on without proof while it is off", async () => {
    const { dlg, calls } = await open([["GET", "/auth/mfa", 200, OFF],
      ["POST", "/auth/mfa/reenroll", 200, { secret_b32: "ABCDEFGHIJKLMNOP", otpauth_uri: "x", qr_svg: QR }]]);
    expect(dlg.textContent).toContain("ยังไม่เปิดใช้ยืนยัน 2 ขั้น");
    expect(dlg.querySelector('[data-act="forget"]')).toBeNull();
    dlg.querySelector<HTMLButtonElement>('[data-act="turn-on"]')!.click();
    await flush(6);
    expect(calls.find((c) => c.path === "/auth/mfa/reenroll")?.body).toEqual({});
    expect(dlg.querySelector(".mfa-qr svg")).not.toBeNull();
  });

  it("forgets every remembered browser on a second click", async () => {
    const { dlg, calls } = await open([["GET", "/auth/mfa", 200, ON], ["DELETE", "/auth/mfa/trusted-devices", 204, null]]);
    const b = dlg.querySelector<HTMLButtonElement>('[data-act="forget"]')!;
    b.click();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    b.click();
    await flush(4);
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/auth/mfa/trusted-devices")).toBe(true);
  });

  it("a wrong code says why", async () => {
    const { dlg } = await open([["GET", "/auth/mfa", 200, ON],
      ["POST", "/auth/mfa/backup-codes", 401, { error: { code: "MFA_FAILED", message: "รหัสยืนยันไม่ถูกต้องหรือหมดเวลา" } }]]);
    dlg.querySelector<HTMLButtonElement>('[data-act="new-codes"]')!.click();
    typeCode(dlg.querySelector<HTMLInputElement>("input[name=code]")!, "000000");
    await flush(6);
    expect(dlg.querySelector(".err")?.textContent).toBe("รหัสยืนยันไม่ถูกต้องหรือหมดเวลา");
  });
});
