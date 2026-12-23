/** Phase 8: Admin sets who sends alert mail, who gets it, and which alerts; can send a test and see what went out. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import { createNotifySettings } from "../src/ui/notify-settings";
import { type Route, flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); document.body.replaceChildren(); });

const SETTINGS = { enabled: true, sender: "it@example.com", recipients: ["it@example.com"],
  min_severity: "down", on_resolve: true, version: 1, updated_at: "2026-11-13T03:00:00Z" };
const GOT = { settings: SETTINGS, smtp: { configured: false, host: "", user: "" } };
const MAIL = (o: object = {}) => ({ id: "m1", event: "opened", sender: "it@example.com", recipients: ["it@example.com"],
  subject: "[IT Ops] ล่ม: Cisco Switch #1", status: "sent", attempts: 1, last_error: "", created_at: "2026-11-13T03:00:00Z",
  sent_at: "2026-11-13T03:00:05Z", ...o });

async function open(routes: Route[] = []) {
  const calls = server([["GET", "/admin/notify", 200, GOT], ["GET", "/admin/notify/log", 200, [MAIL(),
    MAIL({ id: "m2", status: "pending", last_error: "ยังไม่ได้ตั้งค่า SMTP", sent_at: null })]], ...routes]);
  setCsrfToken("t");
  const n = createNotifySettings();
  document.body.append(n.el);
  await n.load();
  await flush();
  return { n, calls, el: n.el };
}

describe("alert mail settings (Admin)", () => {
  it("shows the sender, recipients and choices; warns in words when the mail server is not set up", async () => {
    const { el } = await open();
    expect(el.querySelector<HTMLInputElement>("input[name=sender]")!.value).toBe("it@example.com");
    expect(el.querySelector<HTMLTextAreaElement>("textarea[name=recipients]")!.value).toBe("it@example.com");
    expect(el.querySelector<HTMLInputElement>("input[name=min_severity][value=down]")!.checked).toBe(true);
    expect(el.querySelector<HTMLInputElement>("input[name=on_resolve]")!.checked).toBe(true);
    expect(el.querySelector("[data-smtp]")?.textContent).toContain("ยังไม่ได้ตั้งค่า SMTP");
  });

  it("saves the changes with the version; a refusal is said in words", async () => {
    const saved = { ...GOT, settings: { ...SETTINGS, sender: "it@example.com", recipients: ["a@x.th", "b@x.th"], min_severity: "warn", version: 2 } };
    const { el, calls } = await open([["PUT", "/admin/notify", 200, saved]]);
    el.querySelector<HTMLInputElement>("input[name=sender]")!.value = "it@example.com";
    el.querySelector<HTMLTextAreaElement>("textarea[name=recipients]")!.value = "a@x.th\nb@x.th, \n";
    el.querySelector<HTMLInputElement>("input[name=min_severity][value=warn]")!.checked = true;
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ version: 1, enabled: true, sender: "it@example.com",
      recipients: ["a@x.th", "b@x.th"], min_severity: "warn", on_resolve: true, teams_enabled: false, discord_enabled: false }); // no address typed: none sent
    expect(el.querySelector("[role=status]")?.textContent).toContain("บันทึกแล้ว");

    server([["PUT", "/admin/notify", 422, { error: { code: "BAD_EMAIL", message: "ที่อยู่อีเมลไม่ถูกต้อง: x" } }]]);
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush();
    expect(el.querySelector("[role=alert]")?.textContent).toContain("ที่อยู่อีเมลไม่ถูกต้อง");
  });

  it("sends a test mail and lists what went out, with each status in words", async () => {
    const { el, calls } = await open([["POST", "/admin/notify/test", 202, MAIL({ id: "t1", event: "test", status: "pending" })]]);
    const rows = el.querySelectorAll<HTMLElement>("[data-mail]");
    expect(rows.length).toBe(2);
    expect(rows[0]?.textContent).toContain("ส่งแล้ว");
    expect(rows[1]?.textContent).toContain("รอส่ง");
    expect(rows[1]?.textContent).toContain("ยังไม่ได้ตั้งค่า SMTP");
    el.querySelector<HTMLButtonElement>("[data-act=test]")!.click();
    await flush();
    expect(calls.some((c) => c.method === "POST" && c.path === "/admin/notify/test")).toBe(true);
    expect(el.querySelector("[role=status]")?.textContent).toContain("it@example.com");
  });

  it("subjects are text, never markup", async () => {
    const { el } = await open([["GET", "/admin/notify/log", 200, [MAIL({ subject: "<img src=x onerror=alert(1)>" })]]]);
    expect(el.querySelector("[data-mail] img")).toBeNull();
    expect(el.querySelector("[data-mail]")?.textContent).toContain("<img");
  });
});

describe("Microsoft Teams (SPEC §20.5)", () => {
  const URL = "https://prod-12.southeastasia.logic.azure.com/workflows/abc/triggers/manual/paths/invoke?sig=SECRET";

  it("explains how to get the address; the field is a password and never shows a saved one", async () => {
    const withHint = { ...GOT, settings: { ...SETTINGS, teams_enabled: true, teams_url_hint: "Q987" } };
    const { el } = await open([["GET", "/admin/notify", 200, withHint]]);
    const url = el.querySelector<HTMLInputElement>("input[name=teams_url]")!;
    expect(url.type).toBe("password");
    expect(url.value).toBe("");
    expect(el.querySelector("[data-teams-hint]")?.textContent).toContain("••••Q987");
    expect(el.querySelector<HTMLInputElement>("input[name=teams_enabled]")!.checked).toBe(true);
    expect(el.querySelector(".ns-teams")?.textContent).toContain("Workflows");
  });

  it("saves a new address once; left empty, the saved one stays", async () => {
    const saved = { ...GOT, settings: { ...SETTINGS, teams_enabled: true, teams_url_hint: "CRET", version: 2 } };
    const { el, calls } = await open([["PUT", "/admin/notify", 200, saved]]);
    el.querySelector<HTMLInputElement>("input[name=teams_enabled]")!.checked = true;
    el.querySelector<HTMLInputElement>("input[name=teams_url]")!.value = ` ${URL} `;
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush(4);
    const put = calls.filter((c) => c.method === "PUT");
    expect(put[0]?.body).toMatchObject({ teams_enabled: true, teams_url: URL });
    expect(el.querySelector<HTMLInputElement>("input[name=teams_url]")!.value).toBe(""); // cleared after saving
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush(4);
    expect(calls.filter((c) => c.method === "PUT")[1]?.body).not.toHaveProperty("teams_url");
  });

  it("removes the address on a second click", async () => {
    const withHint = { ...GOT, settings: { ...SETTINGS, teams_enabled: true, teams_url_hint: "Q987" } };
    const { el, calls } = await open([["GET", "/admin/notify", 200, withHint], ["PUT", "/admin/notify", 200, GOT]]);
    const rm = el.querySelector<HTMLButtonElement>("[data-act=teams-remove]")!;
    rm.click();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    rm.click();
    await flush(4);
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ teams_enabled: false, teams_url: "" });
  });

  it("sends a test card and the log says which channel", async () => {
    const card = MAIL({ id: "t1", channel: "teams", event: "test", recipients: [], subject: "[IT Ops] ทดสอบการแจ้งเตือนทาง Teams" });
    const withHint = { ...GOT, settings: { ...SETTINGS, teams_enabled: true, teams_url_hint: "Q987" } };
    const { el, calls } = await open([["GET", "/admin/notify", 200, withHint], ["POST", "/admin/notify/test", 202, card],
      ["GET", "/admin/notify/log", 200, [card, MAIL({ channel: "email" })]]]);
    el.querySelector<HTMLButtonElement>("[data-act=teams-test]")!.click();
    await flush(4);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ channel: "teams" });
    expect(el.querySelector(".ns-ok")?.textContent).toContain("Teams");
    expect(el.querySelector('[data-mail="t1"]')?.textContent).toContain("Teams");
    expect(el.querySelector('[data-mail="m1"]')?.textContent).toContain("อีเมล");
  });
});

describe("Discord (SPEC §22)", () => {
  const URL = "https://discord.com/api/webhooks/1234/SECRETTOKEN";
  const withHint = { ...GOT, settings: { ...SETTINGS, discord_enabled: true, discord_url_hint: "OKEN" } };

  it("shows how to make a webhook and only the last four characters of the saved one", async () => {
    const { el } = await open([["GET", "/admin/notify", 200, withHint]]);
    const box = el.querySelector(".ns-discord")!;
    expect(box.textContent).toContain("Webhooks");
    expect(box.querySelector("[data-discord-hint]")?.textContent).toContain("••••OKEN");
    expect(box.querySelector<HTMLInputElement>("input[name=discord_url]")!.value).toBe(""); // never filled back
    expect(box.querySelector<HTMLInputElement>("input[name=discord_url]")!.type).toBe("password");
    expect(box.querySelector<HTMLInputElement>("input[name=discord_enabled]")!.checked).toBe(true);
  });

  it("sends a typed address once, trimmed, and clears the field after saving", async () => {
    const saved = { ...GOT, settings: { ...SETTINGS, discord_enabled: true, discord_url_hint: "OKEN", version: 2 } };
    const { el, calls } = await open([["PUT", "/admin/notify", 200, saved]]);
    el.querySelector<HTMLInputElement>("input[name=discord_enabled]")!.checked = true;
    el.querySelector<HTMLInputElement>("input[name=discord_url]")!.value = ` ${URL} `;
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush(4);
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ discord_enabled: true, discord_url: URL });
    expect(calls.find((c) => c.method === "PUT")?.body).not.toHaveProperty("teams_url");
    expect(el.querySelector<HTMLInputElement>("input[name=discord_url]")!.value).toBe("");
  });

  it("removes the webhook on a second click", async () => {
    const { el, calls } = await open([["GET", "/admin/notify", 200, withHint], ["PUT", "/admin/notify", 200, GOT]]);
    const rm = el.querySelector<HTMLButtonElement>("[data-act=discord-remove]")!;
    rm.click();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    rm.click();
    await flush(4);
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ discord_enabled: false, discord_url: "" });
  });

  it("sends a test message and the log says Discord", async () => {
    const msg = MAIL({ id: "d1", channel: "discord", event: "test", recipients: [], subject: "[IT Ops] ทดสอบการแจ้งเตือนทาง Discord" });
    const { el, calls } = await open([["GET", "/admin/notify", 200, withHint], ["POST", "/admin/notify/test", 202, msg],
      ["GET", "/admin/notify/log", 200, [msg]]]);
    el.querySelector<HTMLButtonElement>("[data-act=discord-test]")!.click();
    await flush(4);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ channel: "discord" });
    expect(el.querySelector(".ns-ok")?.textContent).toContain("Discord");
    const row = el.querySelector('[data-mail="d1"]')?.textContent ?? "";
    expect(row).toContain("Discord · ทดสอบ");
    expect(row).not.toContain("ถึง");
  });

  it("the test button waits for an address", async () => {
    const { el } = await open();
    expect(el.querySelector<HTMLButtonElement>("[data-act=discord-test]")!.disabled).toBe(true);
    expect(el.querySelector<HTMLButtonElement>("[data-act=discord-remove]")!.hidden).toBe(true);
  });
});

describe("per-site recipients (SPEC §49.4)", () => {
  it("each open site has its own recipients; empty says it uses the ones above", async () => {
    const sites = [{ site_id: "hq", name: "สำนักงานใหญ่", recipients: [] }, { site_id: "b", name: "ไซต์บี", recipients: ["b-it@example.com"] }];
    const calls = server([["GET", "/admin/notify", 200, { ...GOT, sites }], ["GET", "/admin/notify/log", 200, []],
      ["PUT", "/admin/notify/sites/hq", 200, { site_id: "hq", recipients: [] }]]);
    setCsrfToken("t");
    const n = createNotifySettings();
    document.body.append(n.el);
    await n.load();
    await flush();
    const rows = n.el.querySelectorAll<HTMLElement>(".ns-site");
    expect([...rows].map((r) => r.querySelector("input")!.value)).toEqual(["", "b-it@example.com"]);
    rows[0]!.querySelector<HTMLButtonElement>("[data-act=save-site]")!.click();
    await flush();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ recipients: [] });
    expect(n.el.textContent).toContain("สำนักงานใหญ่ ใช้ผู้รับด้านบน");
  });
});
