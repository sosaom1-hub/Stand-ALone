import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchHit } from "../src/api/search";
import { createGlobalSearch } from "../src/ui/global-search";
/** let promises settle (the helpers' flush waits on real timers, which are faked here) */
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });

const hit = (id: string, o: Partial<SearchHit> = {}): SearchHit => ({ id, name: "PC " + id, type_code: "pc", asset_code: null,
  serial_no: null, ip_address: null, hostname: null, matched: "name", matched_value: "PC " + id, placed: true, floor_id: "f1", floor_level: 1,
  floor_name: "ชั้น 1", room_name: "ห้องบัญชี", start_floor: null, ...o });
const HITS = [hit("a", { name: "PC บัญชี <b>", asset_code: "IT2201-02-0002", matched: "asset_code", matched_value: "IT2201-02-0002" }),
  hit("b", { placed: false, floor_id: null, floor_level: null, floor_name: null, room_name: null, start_floor: 2, site_name: "ไซต์ระยอง", matched: "ip_address", matched_value: "10.0.0.5", ip_address: "10.0.0.5" })];

function mount(find = vi.fn<(q: string) => Promise<SearchHit[]>>(async () => HITS)) {
  const onPick = vi.fn();
  const s = createGlobalSearch({ find, onPick });
  document.body.append(s.el);
  const input = s.el.querySelector<HTMLInputElement>("input")!;
  const type = async (v: string) => { input.value = v; input.dispatchEvent(new Event("input")); await vi.advanceTimersByTimeAsync(250); await settle(); };
  const key = (k: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  const options = () => [...s.el.querySelectorAll<HTMLElement>('[role="option"]')];
  return { s, input, find, onPick, type, key, options };
}

describe("search across floors in the header (Task 16)", () => {
  it("is a combobox that asks the server a moment after typing stops", async () => {
    vi.useFakeTimers();
    const { input, find, type } = mount();
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    input.value = "P"; input.dispatchEvent(new Event("input"));
    await type("PC");
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith("PC");
    expect(input.getAttribute("aria-expanded")).toBe("true");
  });

  it("shows what matched and where each device is; names stay text", async () => {
    vi.useFakeTimers();
    const { type, options } = mount();
    await type("PC");
    const [a, b] = options();
    expect(a?.textContent).toContain("PC บัญชี <b>");
    expect(a?.querySelector("b")).toBeNull();
    expect(a?.textContent).toContain("IT2201-02-0002");
    expect(a?.textContent).toContain("ชั้น 1 · ห้องบัญชี");
    expect(b?.textContent).toContain("10.0.0.5");
    expect(b?.textContent).toContain("ยังไม่ได้วาง");
    expect(b?.textContent).toContain("ชั้น 2");
    expect(b?.textContent).toContain("ไซต์ระยอง · ยังไม่ได้วาง"); // away from head office: the site comes first
    expect(a?.textContent).not.toContain("ไซต์");
  });

  it("arrow keys move the active option, Enter picks it and clears the box", async () => {
    vi.useFakeTimers();
    const { input, type, key, options, onPick } = mount();
    await type("PC");
    expect(options()[0]?.getAttribute("aria-selected")).toBe("true");
    key("ArrowDown");
    expect(options()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe(options()[1]?.id);
    key("ArrowDown"); // stays on the last
    key("ArrowUp");
    key("Enter");
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("a click picks too; Escape closes, then clears", async () => {
    vi.useFakeTimers();
    const { input, type, key, options, onPick } = mount();
    await type("PC");
    options()[1]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
    await type("PC");
    key("Escape");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.value).toBe("PC");
    key("Escape");
    expect(input.value).toBe("");
  });

  it("says when nothing matches, and ignores answers to an older query", async () => {
    vi.useFakeTimers();
    let release: (v: SearchHit[]) => void = () => undefined;
    const find = vi.fn((q: string) => (q === "slow" ? new Promise<SearchHit[]>((r) => { release = r; }) : Promise.resolve([])));
    const { s, type } = mount(find);
    await type("slow");
    await type("zzz");
    expect(s.el.querySelector("[data-empty]")?.textContent).toContain("zzz");
    release(HITS); // the old answer arrives late
    await settle();
    expect(s.el.querySelectorAll('[role="option"]').length).toBe(0);
  });

  it("Ctrl+K or / jumps to the box from anywhere (not while typing elsewhere)", () => {
    const { s, input } = mount();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
    expect(document.activeElement).toBe(input);
    input.blur();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
    expect(document.activeElement).toBe(input);
    s.dispose();
  });
});

describe("search shows the value it found (CR.3, CR.8)", () => {
  it("a service tag, model or MAC match shows that value, not the asset code", async () => {
    vi.useFakeTimers();
    const find = vi.fn(async () => [
      hit("t", { asset_code: "IT-77", matched: "service_tag", matched_value: "7QK2XY3" }),
      hit("m", { asset_code: "IT-78", matched: "model", matched_value: "OptiPlex 7010" }),
      hit("x", { asset_code: "IT-79", matched: "mac_address", matched_value: "aa:bb:cc:dd:ee:01" }),
    ]);
    const { type, options } = mount(find);
    await type("x");
    const [t, m, x] = options().map((o) => o.querySelector(".gs-m")?.textContent);
    expect(t).toBe("Service tag 7QK2XY3");
    expect(m).toBe("รุ่น OptiPlex 7010");
    expect(x).toBe("MAC aa:bb:cc:dd:ee:01");
  });

  it("a name match shows the asset code when there is one", async () => {
    vi.useFakeTimers();
    const { type, options } = mount(vi.fn(async () => [hit("n", { asset_code: "IT-80" })]));
    await type("PC");
    expect(options()[0]?.querySelector(".gs-m")?.textContent).toBe("รหัส IT-80");
  });

  it("the box takes at most 100 characters, as the server does", () => {
    const { input } = mount();
    expect(input.maxLength).toBe(100);
  });
});

describe("pages and modules in the same box (Q17)", () => {
  const TARGETS = [
    { id: "reports#ma", label: "MA คอมพิวเตอร์ประจำเดือน", hint: "รายงาน", icon: "computer" as const, words: ["ma", "maintenance"] },
    { id: "reports#all", label: "ฐานข้อมูลทั้งหมด (Excel)", hint: "รายงาน", icon: "database" as const, words: [] },
  ];
  function mountWith(find = vi.fn<(q: string) => Promise<SearchHit[]>>(async () => HITS)) {
    const onPick = vi.fn();
    const onGo = vi.fn();
    const s = createGlobalSearch({ find, onPick, targets: () => TARGETS, onGo });
    document.body.append(s.el);
    const input = s.el.querySelector<HTMLInputElement>("input")!;
    const type = (v: string) => { input.value = v; input.dispatchEvent(new Event("input")); };
    const key = (k: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    const options = () => [...s.el.querySelectorAll<HTMLElement>('[role="option"]')];
    return { s, input, find, onPick, onGo, type, key, options };
  }

  it("shows matching pages at once, above the devices that come later", async () => {
    vi.useFakeTimers();
    const { type, options, find, s } = mountWith();
    type("ma");
    expect(options().map((o) => o.dataset["kind"])).toEqual(["page"]); // before the server answers
    expect(options()[0]?.textContent).toContain("MA คอมพิวเตอร์ประจำเดือน");
    expect(options()[0]?.textContent).toContain("รายงาน");
    expect(options()[0]?.getAttribute("aria-selected")).toBe("true");
    await vi.advanceTimersByTimeAsync(250); await settle();
    expect(find).toHaveBeenCalledWith("ma");
    expect(options().map((o) => o.dataset["kind"])).toEqual(["page", "asset", "asset"]);
    expect([...s.el.querySelectorAll(".gs-group")].map((g) => g.textContent)).toEqual(["หน้า / โมดูล", "อุปกรณ์"]);
  });

  it("Enter on a page goes there and clears the box; a device below still picks the device", async () => {
    vi.useFakeTimers();
    const { type, key, input, onGo, onPick, options } = mountWith();
    type("ฐานข้อมูลทั้งหมด");
    key("Enter");
    expect(onGo).toHaveBeenCalledWith(TARGETS[1]);
    expect(input.value).toBe("");
    type("ma");
    await vi.advanceTimersByTimeAsync(250); await settle();
    key("ArrowDown");
    expect(options()[1]?.getAttribute("aria-selected")).toBe("true");
    key("Enter");
    expect(onPick).toHaveBeenCalledWith(HITS[0]);
  });

  it("says nothing was found only when neither pages nor devices match", async () => {
    vi.useFakeTimers();
    const { type, s } = mountWith(vi.fn(async () => []));
    type("ma");
    await vi.advanceTimersByTimeAsync(250); await settle();
    expect(s.el.querySelector("[data-empty]")).toBeNull();
    type("zzz");
    await vi.advanceTimersByTimeAsync(250); await settle();
    expect(s.el.querySelector("[data-empty]")?.textContent).toContain("zzz");
  });
});
