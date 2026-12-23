import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import { AP, FLOOR, TYPES } from "./fixtures";
import { PERMS, flush, server } from "./helpers";

const me = { user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role: "it_system",
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS["it_system"] };
const buildings = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];

afterEach(() => vi.unstubAllGlobals());

async function boot(routes: Parameters<typeof server>[0]) {
  server([["GET", "/auth/me", 200, me], ...routes]);
  document.body.replaceChildren();
  const el = document.createElement("div");
  document.body.append(el);
  await start(el);
  await flush(5);
  return el;
}

/** the arrange mode's "อุปกรณ์" panel (P6.15) opens with it; "เพิ่มใหม่" lists the types */
function addFromPanel(el: HTMLElement, code: string): void {
  const panel = el.querySelector<HTMLElement>("#device-panel")!;
  expect(panel.hidden).toBe(false);
  panel.querySelector<HTMLButtonElement>('[data-tab="new"]')!.click();
  panel.querySelector<HTMLButtonElement>(`[data-type="${code}"]`)!.click();
}

describe("shell with floor data", () => {
  it("loads floor 1, lists equipment and falls back gracefully without WebGL", async () => {
    const el = await boot([["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
                           ["GET", "/floors/f1", 200, FLOOR]]);
    expect(el.querySelector("#floor-name")?.textContent).toContain("ชั้น 1");
    expect(el.querySelectorAll(".asset-list [data-id]").length).toBe(4);
    expect(el.querySelector(".fallback")?.textContent).toContain("WebGL"); // jsdom has no WebGL
    expect(el.querySelector(".rack-list")?.textContent).toContain("ใช้ 1/9 U");
  });

  it("clicking a device opens the drawer with its location", async () => {
    const el = await boot([["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
                           ["GET", "/floors/f1", 200, FLOOR], ["GET", "/assets/ap1", 200, AP]]);
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="ap1"]')!.click();
    await flush();
    const d = el.querySelector(".drawer")!;
    expect(d.classList.contains("on")).toBe(true);
    expect(d.textContent).toContain("ชั้น 1 · พื้นที่ส่วนกลาง");
    d.querySelector<HTMLButtonElement>(".x")!.click();
    expect(d.classList.contains("on")).toBe(false);
  });

  it("explains an empty system", async () => {
    const el = await boot([["GET", "/buildings", 200, []], ["GET", "/asset-types", 200, TYPES]]);
    expect(el.querySelector(".stage-msg")?.textContent).toContain("app.seed floor1");
  });
});

describe("edit mode", () => {
  const base: Parameters<typeof server>[0] = [["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR]];

  it("is not offered to viewers", async () => {
    server([["GET", "/auth/me", 200, { ...me, user: { ...me.user, role: "it_operator" }, permissions: PERMS["it_operator"] }], ...base]);
    document.body.replaceChildren();
    const el = document.createElement("div");
    document.body.append(el);
    await start(el);
    await flush(5);
    expect(el.querySelector("#edit-mode")).toBeNull();
  });

  it("palette click adds a device in the middle of the floor and opens it", async () => {
    const created = { ...AP, id: "new1", name: "Access Point ใหม่", version: 1 };
    const el = await boot([...base, ["POST", "/assets", 201, created], ["PUT", "/assets/new1/placement", 200, {}],
                           ["GET", "/assets/new1", 200, created]]);
    const toggle = el.querySelector<HTMLButtonElement>("#edit-mode")!;
    toggle.click();
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const dock = el.querySelector<HTMLElement>(".dock")!;
    expect(dock.classList.contains("on")).toBe(true);
    addFromPanel(el, "access_point");
    await flush(6);
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls;
    const post = calls.find(([u, i]) => u.endsWith("/assets") && i.method === "POST")!;
    expect(JSON.parse(String(post[1].body))).toEqual({ name: "Access Point ใหม่", type_code: "access_point" });
    const put = calls.find(([u, i]) => u.endsWith("/assets/new1/placement") && i.method === "PUT")!;
    const body = JSON.parse(String(put[1].body));
    expect(body).toMatchObject({ mode: "floor", version: 0, floor_id: "f1", x_m: 12.15, y_m: 6.1, mount: "ceiling" });
    expect(body.z_m).toBeGreaterThan(2);
    expect(el.querySelector(".drawer h2")?.textContent).toBe("Access Point ใหม่");
  });
});

describe("desk placement", () => {
  const desk = { id: "d1", floor_id: "f1", room_id: null, kind: "desk", x_m: 12.15, y_m: 4.5, z_m: 0, w_m: 6, d_m: 4,
    h_m: 0.75, rotation_deg: 0, props: { label: "เคาน์เตอร์" }, version: 1 };
  const withDesk = {
    ...FLOOR, fixtures: [desk],
    assets: FLOOR.assets.map((a) => a.asset.id === "pc1" ? { ...a, placement: { ...a.placement, mount: "desk", z_m: 0.75 } } : a),
  };
  const base: Parameters<typeof server>[0] = [["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, withDesk]];
  const puts = () => (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls
    .filter(([u, i]) => u.endsWith("/placement") && i.method === "PUT").map(([, i]) => JSON.parse(String(i.body)));

  it("a device added onto a desk stands on its top", async () => {
    const created = { ...AP, id: "new2", name: "คอมพิวเตอร์ (PC) ใหม่", type_code: "pc", version: 1 };
    const el = await boot([...base, ["POST", "/assets", 201, created], ["PUT", "/assets/new2/placement", 200, {}],
                           ["GET", "/assets/new2", 200, created]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    addFromPanel(el, "pc"); // middle of the floor = on the desk
    await flush(6);
    expect(puts()[0]).toMatchObject({ x_m: 12.15, y_m: 6.1, mount: "desk", z_m: 0.75 });
  });

  it("ceiling devices stay on the ceiling even above a desk", async () => {
    const created = { ...AP, id: "new3", name: "Access Point ใหม่", version: 1 };
    const el = await boot([...base, ["POST", "/assets", 201, created], ["PUT", "/assets/new3/placement", 200, {}],
                           ["GET", "/assets/new3", 200, created]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    addFromPanel(el, "access_point");
    await flush(6);
    expect(puts()[0]).toMatchObject({ mount: "ceiling" });
  });

  it("the drawer names the desk", async () => {
    const el = await boot([...base, ["GET", "/assets/pc1", 200, { ...AP, id: "pc1", type_code: "pc" }]]);
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="pc1"]')!.click();
    await flush();
    expect(el.querySelector(".drawer")?.textContent).toContain("บนโต๊ะ (เคาน์เตอร์)");
  });
});

describe("accessibility structure (R7 audit)", () => {
  const routes: Parameters<typeof server>[0] = [["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR], ["GET", "/assets/ap1", 200, AP]];

  it("has a main landmark, the floor name as the page h1 and the drawer title as h2", async () => {
    const el = await boot(routes);
    expect(el.querySelector("main")).not.toBeNull();
    expect(el.querySelector("h1#floor-name")?.textContent).toBe("ชั้น 1");
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="ap1"]')!.click();
    await flush();
    expect(el.querySelector(".drawer h2")?.textContent).toBe("Aruba AP #1");
  });

  it("Escape closes the drawer wherever focus is, except in a text field", async () => {
    const el = await boot(routes);
    const item = el.querySelector<HTMLButtonElement>('.asset-list [data-id="ap1"]')!;
    item.click();
    await flush();
    const search = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.focus();
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(el.querySelector(".drawer")!.classList.contains("on")).toBe(true);
    item.focus();
    item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(el.querySelector(".drawer")!.classList.contains("on")).toBe(false);
  });

  it("toolbar toggles keep an accessible name when their text is hidden on phones", async () => {
    const el = await boot(routes);
    for (const b of el.querySelectorAll<HTMLButtonElement>(".bar button")) {
      expect(b.getAttribute("aria-label") ?? "", b.id || b.className).not.toBe("");
    }
    const edit = el.querySelector<HTMLButtonElement>("#edit-mode")!;
    el.querySelector<HTMLButtonElement>("#view-2d")!.click();
    expect(edit.getAttribute("aria-label")).toBe("แก้ผัง");
  });

  it("offers a skip link to the view toolbar", async () => {
    const el = await boot(routes);
    const skip = el.querySelector<HTMLAnchorElement>("a.skip");
    expect(skip?.getAttribute("href")).toBe("#stage");
    expect(skip?.textContent).toBe("ข้ามไปยังผังชั้น");
  });
});

describe("roles v2: controls follow permissions (SPEC §16.4)", () => {
  const routes: Parameters<typeof server>[0] = [["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR]];
  const as = async (role: string) => {
    server([["GET", "/auth/me", 200, { ...me, user: { ...me.user, role }, permissions: PERMS[role] }], ...routes]);
    document.body.replaceChildren();
    const el = document.createElement("div");
    document.body.append(el);
    await start(el);
    await flush(5);
    return el;
  };

  it("IT Support can arrange devices in 3D but not edit the floor plan in 2D", async () => {
    const el = await as("it_support");
    const edit = el.querySelector<HTMLButtonElement>("#edit-mode")!;
    el.querySelector<HTMLButtonElement>("#view-3d")!.click(); // the last view is remembered across tests
    expect(edit.hidden).toBe(false);
    el.querySelector<HTMLButtonElement>("#view-2d")!.click();
    expect(edit.hidden).toBe(true);
    expect(el.querySelector("#add-floor")).toBeNull();
  });

  it("IT System edits both; only Admin adds floors; IT Operator only looks", async () => {
    const sys = await as("it_system");
    sys.querySelector<HTMLButtonElement>("#view-2d")!.click();
    expect(sys.querySelector<HTMLButtonElement>("#edit-mode")!.hidden).toBe(false);
    expect(sys.querySelector("#add-floor")).toBeNull();
    expect((await as("admin")).querySelector("#add-floor")).not.toBeNull();
    expect((await as("it_operator")).querySelector("#edit-mode")).toBeNull();
  });

  it("shows the role by its new name", async () => {
    const el = await as("it_support");
    expect(el.querySelector(".who")?.textContent).toContain("IT Support");
  });
});

describe("users page in the shell (P6.2)", () => {
  const routes: Parameters<typeof server>[0] = [["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR], ["GET", "/users", 200, []]];
  const as = async (role: string, path = "/") => {
    history.replaceState(null, "", path);
    server([["GET", "/auth/me", 200, { ...me, user: { ...me.user, role }, permissions: PERMS[role] }], ...routes]);
    document.body.replaceChildren();
    const el = document.createElement("div");
    document.body.append(el);
    await start(el);
    await flush(6);
    return el;
  };

  it("only Admins get the button; it opens the page at /users and closes back to the floor", async () => {
    expect((await as("it_system")).querySelector("#users-btn")).toBeNull();
    const el = await as("admin");
    el.querySelector<HTMLButtonElement>("#users-btn")!.click();
    await flush();
    expect(el.querySelector(".users-page")).not.toBeNull();
    expect(location.pathname).toBe("/users");
    el.querySelector<HTMLButtonElement>(".users-page [aria-label='ปิดหน้าผู้ใช้']")!.click();
    await flush();
    await new Promise((r) => setTimeout(r, 50)); // UX.24: X goes back in history (async popstate)
    expect(el.querySelector(".users-page")).toBeNull();
    expect(location.pathname).not.toBe("/users");
  });

  it("opens straight from a /users link, but not for people without the right", async () => {
    expect((await as("admin", "/users")).querySelector(".users-page")).not.toBeNull();
    const denied = await as("it_support", "/users");
    expect(denied.querySelector(".users-page")).toBeNull();
    expect(denied.querySelector(".toast.on")?.textContent).toContain("ไม่มีสิทธิ์เปิดหน้านี้"); // UX.50: say why, not a silent redirect
    history.replaceState(null, "", "/");
  });

  it("the import page (data.import: Admin, IT System) opens at /import and swaps with the users page", async () => {
    // nav-rail B: the button sits on the register page, not in the rail
    expect((await as("it_support", "/assets")).querySelector("#import-btn")).toBeNull();
    expect((await as("it_system", "/assets")).querySelector("#import-btn")).not.toBeNull();
    const el = await as("admin", "/assets");
    el.querySelector<HTMLButtonElement>("#import-btn")!.click();
    await flush();
    expect(el.querySelector(".import-page")).not.toBeNull();
    expect(location.pathname).toBe("/import");
    el.querySelector<HTMLButtonElement>("#users-btn")!.click();
    await flush();
    expect(el.querySelector(".import-page")).toBeNull();
    expect(el.querySelector(".users-page")).not.toBeNull();
    expect((await as("it_system", "/import")).querySelector(".import-page")).not.toBeNull();
    expect((await as("it_operator", "/import")).querySelector(".import-page")).toBeNull();
    history.replaceState(null, "", "/");
  });

  it("the database page is Admin's only (SPEC §16.17: no other role sees it), even from a /database link", async () => {
    for (const r of ["it_system", "it_support", "it_operator"]) {
      const el = await as(r, "/database");
      expect(el.querySelector("#db-btn")).toBeNull();
      expect(el.querySelector(".db-page")).toBeNull();
    }
    const el = await as("admin");
    expect(el.querySelector("#db-btn")).not.toBeNull();
    history.replaceState(null, "", "/");
  });

  it("everyone gets the history page", async () => {
    for (const r of ["it_operator", "admin"]) expect((await as(r)).querySelector("#history-btn")).not.toBeNull();
  });
});

describe("search across floors in the header (Task 16)", () => {
  const routes: Parameters<typeof server>[0] = [["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR], ["GET", "/assets/ap1", 200, AP]];
  const hit = { id: "ap1", name: "Aruba AP #1", type_code: "access_point", asset_code: null, serial_no: null, ip_address: "192.0.2.21",
    hostname: null, matched: "ip_address", matched_value: "192.0.2.21", placed: true, floor_id: "f1", floor_level: 1, floor_name: "ชั้น 1", room_name: null, start_floor: null };

  async function pick(el: HTMLElement): Promise<void> {
    const input = el.querySelector<HTMLInputElement>("#global-search")!;
    input.value = "10.10";
    input.dispatchEvent(new Event("input"));
    await new Promise((r) => setTimeout(r, 260));
    await flush(3);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush(5);
  }

  it("a hit on a floor opens that device", async () => {
    const el = await boot([...routes, ["GET", "/search?q=10.10&limit=12", 200, [hit]]]);
    expect(el.querySelector("header #global-search")).not.toBeNull();
    await pick(el);
    expect(el.querySelector(".drawer h2")?.textContent).toBe("Aruba AP #1");
  });

  it("a device not on any plan says where it can be placed", async () => {
    const el = await boot([...routes, ["GET", "/search?q=10.10&limit=12", 200,
      [{ ...hit, id: "x9", name: "จอรอวาง", placed: false, floor_id: null, floor_level: null, floor_name: null, start_floor: 1 }]]]);
    await pick(el);
    expect(el.querySelector(".toast")?.textContent).toContain("จอรอวาง ยังไม่ได้วางบนผัง (รอวางชั้น 1)");
  });
});

describe("sidebar ภาพรวม and ข้อมูล tabs", () => {
  const routes: Parameters<typeof server>[0] = [["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR], ["GET", "/assets?placed=false&floor=f1&page_size=1", 200, { items: [], total: 2, page: 1, page_size: 1 }]];

  it("are filled in (no 'coming soon') and only offer what the role may open", async () => {
    const el = await boot(routes);
    el.querySelector<HTMLButtonElement>("#tab-dashboard")!.click();
    const overview = el.querySelector<HTMLElement>("#panel-dashboard")!;
    expect(overview.textContent).not.toContain("กำลังพัฒนา");
    expect(overview.querySelector("h3")?.textContent).toBe("ชั้น 1");
    expect(overview.querySelectorAll("[data-status]").length).toBe(6);
    el.querySelector<HTMLButtonElement>("#tab-data")!.click();
    await flush(4);
    const info = el.querySelector<HTMLElement>("#panel-data")!;
    expect(info.textContent).not.toContain("กำลังพัฒนา");
    expect(info.textContent).toContain("สำนักงานใหญ่");
    expect(info.querySelector("[data-waiting]")?.textContent).toContain("รอวางในชั้นนี้ 2");
    expect(info.querySelector('[data-link="history"]')).not.toBeNull();
    expect(info.querySelector('[data-link="database"]')).toBeNull(); // Admin only
    expect(info.querySelector("[data-backup]")).toBeNull();
  });
});
