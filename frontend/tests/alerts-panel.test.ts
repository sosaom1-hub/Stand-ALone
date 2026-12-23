import { afterEach, describe, expect, it, vi } from "vitest";
import type { Alert } from "../src/api/monitor";
import { createAlertsPanel } from "../src/ui/alerts-panel";
import { flush, server } from "./helpers";

const al = (o: Partial<Alert>): Alert => ({
  id: "x1", asset_id: "a1", asset_name: "Core <Switch>", severity: "down", title: "Core <Switch> ไม่ตอบสนอง",
  detail: "ping: ไม่ตอบ 3 ครั้งติดกัน", state: "open", opened_at: "2026-11-11T02:00:00Z", acked_at: null, acked_by_name: null,
  resolved_at: null, resolved_by_name: null, note: null, ...o,
});

function mount(canAck = true) {
  const onOpen = vi.fn(), onChanged = vi.fn(async () => {});
  const p = createAlertsPanel({ canAck, canConfig: false, onOpen, onChanged });
  document.body.append(p.el);
  return { p, onOpen, onChanged, el: p.el };
}
const item = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`[data-alert="${id}"]`)!;

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe("alerts panel", () => {
  it("lists open alerts first, then acknowledged, as text", () => {
    const { p, el } = mount();
    p.set([al({ id: "x2", state: "ack", severity: "warn", acked_by_name: "สมชาย", title: "AP ตอบช้า" }), al({})], true);
    const ids = [...el.querySelectorAll<HTMLElement>("[data-alert]")].map((x) => x.dataset["alert"]);
    expect(ids).toEqual(["x1", "x2"]);
    expect(item(el, "x1").querySelector("b")?.textContent).toBe("Core <Switch> ไม่ตอบสนอง");
    expect(item(el, "x1").querySelector("b")?.children.length).toBe(0);
    expect(item(el, "x2").textContent).toContain("รับทราบโดย สมชาย");
    expect(p.openCount()).toBe(1);
  });

  it("says when nothing is wrong, and warns when the checker is not running", () => {
    const { p, el } = mount();
    p.set([], true);
    expect(el.textContent).toContain("ไม่มีแจ้งเตือน");
    p.set([], false);
    expect(el.querySelector(".monitor-off")?.textContent).toContain("ตัวตรวจไม่ทำงาน");
  });

  it("acknowledges an alert", async () => {
    const calls = server([["POST", "/alerts/x1/ack", 200, al({ state: "ack" })]]);
    const { p, el, onChanged } = mount();
    p.set([al({})], true);
    item(el, "x1").querySelector<HTMLButtonElement>("[data-act=ack]")!.click();
    await flush();
    expect(calls.some((c) => c.method === "POST" && c.path === "/alerts/x1/ack")).toBe(true);
    expect(onChanged).toHaveBeenCalled();
  });

  it("closing by hand asks once more first", async () => {
    const calls = server([["POST", "/alerts/x1/resolve", 200, al({ state: "resolved" })]]);
    const { p, el } = mount();
    p.set([al({})], true);
    const b = item(el, "x1").querySelector<HTMLButtonElement>("[data-act=resolve]")!;
    b.click();
    expect(calls.length).toBe(0);
    expect(b.textContent).toContain("ยืนยัน");
    b.click();
    await flush();
    expect(calls.some((c) => c.path === "/alerts/x1/resolve")).toBe(true);
  });

  it("shows the server's refusal", async () => {
    server([["POST", "/alerts/x1/ack", 409, { error: { code: "ALERT_RESOLVED", message: "แจ้งเตือนนี้ปิดไปแล้ว" } }]]);
    const { p, el } = mount();
    p.set([al({})], true);
    item(el, "x1").querySelector<HTMLButtonElement>("[data-act=ack]")!.click();
    await flush();
    expect(el.querySelector("[role=alert]")?.textContent).toContain("ปิดไปแล้ว");
  });

  it("clicking the alert opens the device", () => {
    const { p, el, onOpen } = mount();
    p.set([al({})], true);
    item(el, "x1").querySelector<HTMLButtonElement>(".al-open")!.click();
    expect(onOpen).toHaveBeenCalledWith("a1");
  });

  it("without alert.ack there are no buttons", () => {
    const { p, el } = mount(false);
    p.set([al({})], true);
    expect(el.querySelector("[data-act]")).toBeNull();
  });

  it("people with monitoring.config can put the whole floor into maintenance", async () => {
    const calls = server([["POST", "/maintenance-windows", 201, {}], ["DELETE", "/maintenance-windows/w9", 204, null]]);
    const onChanged = vi.fn(async () => {});
    const p = createAlertsPanel({ canAck: true, canConfig: true, onOpen: vi.fn(), onChanged });
    document.body.append(p.el);
    p.setFloor({ id: "f1", name: "ชั้น 1" }, [{ id: "w9", asset_id: null, floor_id: "f1", starts_at: "2026-11-11T02:00:00Z",
      ends_at: "2026-11-11T04:00:00Z", reason: "ไฟดับทั้งชั้น", created_at: "2026-11-11T01:00:00Z", created_by_name: "สมชาย", cancelled_at: null }]);
    expect(p.el.querySelector("[data-window=w9]")?.textContent).toContain("ไฟดับทั้งชั้น");
    const f = p.el.querySelector<HTMLFormElement>("form.mw-form")!;
    (f.querySelector("[name=reason]") as HTMLInputElement).value = "ซ่อมสายไฟ";
    f.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    const body = calls.find((c) => c.method === "POST")?.body as Record<string, string>;
    expect(body.reason).toBe("ซ่อมสายไฟ");
    expect(body.floor_id).toBe("f1");
    p.el.querySelector<HTMLButtonElement>("[data-window=w9] [data-act=cancel-window]")!.click();
    await flush();
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("without monitoring.config there is no floor form", () => {
    const p = createAlertsPanel({ canAck: true, canConfig: false, onOpen: vi.fn(), onChanged: vi.fn(async () => {}) });
    p.setFloor({ id: "f1", name: "ชั้น 1" }, []);
    expect(p.el.querySelector("form.mw-form")).toBeNull();
  });
});
