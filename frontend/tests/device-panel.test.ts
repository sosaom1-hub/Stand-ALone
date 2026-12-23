import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssetRow } from "../src/api/assets";
import { ASSET_MIME, TYPE_MIME } from "../src/lib/device-place";
import { createDevicePanel } from "../src/ui/device-panel";
import { TYPES } from "./fixtures";
import { flush } from "./helpers";

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });

const row = (id: string, name: string, type_code: string, o: Partial<AssetRow> = {}) =>
  ({ id, name, type_code, asset_code: null, ip_address: null, start_floor: null, ...o }) as AssetRow;
const WAITING = [row("a1", "PC บัญชี <b>", "pc", { asset_code: "AS-001" }), row("a2", "AP ชั้น 1", "access_point", { start_floor: 1, ip_address: "10.0.0.9" })];

async function mount(o: { canAdd?: boolean; canPlace?: boolean; waiting?: AssetRow[] } = {}) {
  const listWaiting = vi.fn(async (q: string) => (o.waiting ?? WAITING).filter((r) => r.name.includes(q)));
  const onPlace = vi.fn(), onAdd = vi.fn(), onDrag = vi.fn();
  const p = createDevicePanel({ types: () => TYPES, level: () => 1, canAdd: o.canAdd ?? true, canPlace: o.canPlace ?? true,
    listWaiting, thumb: (t) => `data:image/png;base64,${t.code}`, onPlace, onAdd, onDrag });
  document.body.append(p.el);
  await p.refresh();
  await flush();
  const q = p.el.querySelector<HTMLInputElement>("#device-q")!;
  const type = (v: string) => { q.value = v; q.dispatchEvent(new Event("input")); };
  const tab = (t: string) => p.el.querySelector<HTMLButtonElement>(`[data-tab="${t}"]`)!;
  return { p, el: p.el, listWaiting, onPlace, onAdd, onDrag, type, tab };
}
function dragStart(card: Element) {
  const data = new Map<string, string>();
  const ev = new Event("dragstart", { bubbles: true });
  Object.defineProperty(ev, "dataTransfer", { value: { setData: (k: string, v: string) => data.set(k, v), effectAllowed: "" } });
  card.dispatchEvent(ev);
  return data;
}

describe("device panel in the arrange mode (P6.15)", () => {
  it("opens on the devices still waiting for a spot, this floor's first, names as text", async () => {
    const { el, tab } = await mount();
    expect(tab("waiting").getAttribute("aria-pressed")).toBe("true");
    expect(tab("waiting").textContent).toContain("2");
    const cards = [...el.querySelectorAll<HTMLElement>("[data-asset]")];
    expect(cards.map((c) => c.dataset["asset"])).toEqual(["a2", "a1"]);
    expect(cards[0]?.textContent).toContain("รอวางชั้นนี้");
    expect(cards[0]?.textContent).toContain("10.0.0.9");
    expect(cards[1]?.textContent).toContain("PC บัญชี <b>");
    expect(cards[1]?.querySelector("b")).toBeNull();
  });

  it("searches the waiting list on the server, a moment after typing stops", async () => {
    const { type, listWaiting, el } = await mount();
    vi.useFakeTimers();
    listWaiting.mockClear();
    type("A");
    type("AP");
    expect(listWaiting).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(listWaiting).toHaveBeenCalledTimes(1);
    expect(listWaiting).toHaveBeenCalledWith("AP");
    expect([...el.querySelectorAll<HTMLElement>("[data-asset]")].map((c) => c.dataset["asset"])).toEqual(["a2"]);
  });

  it("says so when everything is already on the plan", async () => {
    const { el } = await mount({ waiting: [] });
    expect(el.querySelector("[data-empty]")?.textContent).toContain("ทุกอุปกรณ์อยู่บนผังแล้ว");
  });

  it("click puts a waiting device near the middle; dragging carries its id", async () => {
    const { el, onPlace, onDrag } = await mount();
    const card = el.querySelector<HTMLElement>('[data-asset="a1"]')!;
    card.click();
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
    expect(dragStart(card).get(ASSET_MIME)).toBe("a1");
    expect(onDrag).toHaveBeenLastCalledWith({ kind: "asset", row: expect.objectContaining({ id: "a1" }) });
    card.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(onDrag).toHaveBeenLastCalledWith(null);
  });

  it("the new tab shows types as picture cards by group, filtered by typing", async () => {
    const { el, tab, type, onAdd } = await mount();
    tab("new").click();
    expect(tab("new").getAttribute("aria-pressed")).toBe("true");
    expect(el.querySelectorAll("[data-type]").length).toBe(TYPES.length);
    expect(el.querySelector('[data-type="switch"] img')?.getAttribute("src")).toBe("data:image/png;base64,switch");
    el.querySelector<HTMLButtonElement>('[data-group="wireless"]')!.click();
    expect([...el.querySelectorAll<HTMLElement>("[data-type]")].map((c) => c.dataset["type"])).toEqual(["access_point"]);
    el.querySelector<HTMLButtonElement>('[data-group=""]')!.click();
    type("สวิตช์");
    const sw = el.querySelector<HTMLElement>('[data-type="switch"]')!;
    expect(el.querySelectorAll("[data-type]").length).toBe(1);
    expect(dragStart(sw).get(TYPE_MIME)).toBe("switch");
    sw.click();
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ code: "switch" }));
  });

  it("without the right to add devices there is no new tab; without the right to move, no waiting tab", async () => {
    expect((await mount({ canAdd: false })).el.querySelector('[data-tab="new"]')).toBeNull();
    const m = await mount({ canPlace: false });
    expect(m.el.querySelector('[data-tab="waiting"]')).toBeNull();
    expect(m.el.querySelectorAll("[data-type]").length).toBe(TYPES.length);
  });
});

describe("the copier card (a second look of the printer type)", () => {
  const PRINTER = { ...TYPES[3]!, code: "printer", name_th: "เครื่องพิมพ์", name_en: "Printer", sort: 9 };
  async function mountWithPrinter() {
    const onAdd = vi.fn(), onDrag = vi.fn();
    const p = createDevicePanel({ types: () => [...TYPES, PRINTER], level: () => 1, canAdd: true, canPlace: false,
      listWaiting: async () => [], thumb: (t, name) => `data:image/png;base64,${name ?? t.code}`, onPlace: vi.fn(), onAdd, onDrag });
    document.body.append(p.el);
    await p.refresh();
    return { el: p.el, onAdd, onDrag };
  }

  it("is offered next to the printer, with its own picture, and found by ถ่ายเอกสาร / copier", async () => {
    const { el } = await mountWithPrinter();
    const card = el.querySelector<HTMLElement>('[data-look="mfp"]')!;
    expect(card.textContent).toContain("เครื่องถ่ายเอกสาร");
    expect(card.dataset["type"]).toBe("printer");
    expect(card.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,เครื่องถ่ายเอกสาร ใหม่");
    const q = el.querySelector<HTMLInputElement>("#device-q")!;
    for (const word of ["ถ่ายเอกสาร", "copier"]) {
      q.value = word;
      q.dispatchEvent(new Event("input"));
      expect([...el.querySelectorAll<HTMLElement>("[data-type]")].map((c) => c.dataset["look"] ?? c.dataset["type"])).toEqual(["mfp"]);
    }
  });

  it("adds a printer named so it is drawn as the copier; dragging carries that name", async () => {
    const { el, onAdd, onDrag } = await mountWithPrinter();
    const card = el.querySelector<HTMLElement>('[data-look="mfp"]')!;
    card.click();
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ code: "printer" }), "เครื่องถ่ายเอกสาร ใหม่");
    const data = dragStart(card);
    expect(data.get(TYPE_MIME)).toBe("printer");
    expect(onDrag).toHaveBeenLastCalledWith({ kind: "type", type: expect.objectContaining({ code: "printer" }), name: "เครื่องถ่ายเอกสาร ใหม่" });
  });
});
