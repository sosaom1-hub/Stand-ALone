import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../src/scene/decor/catalog";
import { DECOR_MIME, createDecorPanel } from "../src/ui/decor-panel";

afterEach(() => document.body.replaceChildren());

function mount(thumb: (id: string) => string | null = () => null) {
  const onAdd = vi.fn(), onDrag = vi.fn();
  const p = createDecorPanel({ thumb, onAdd, onDrag });
  document.body.append(p.el);
  const cards = () => [...p.el.querySelectorAll<HTMLButtonElement>("[data-model]")].map((c) => c.dataset["model"]);
  const search = p.el.querySelector<HTMLInputElement>("#decor-q")!;
  const type = (q: string) => { search.value = q; search.dispatchEvent(new Event("input")); };
  return { p, onAdd, onDrag, cards, type };
}

describe("decor catalog panel (SPEC §16.12)", () => {
  it("shows every item as a card with its picture and Thai name", () => {
    const { p, cards } = mount((id) => `data:image/png;base64,${id}`);
    expect(cards()).toHaveLength(CATALOG.length);
    const plant = p.el.querySelector<HTMLElement>('[data-model="plant-tall"]')!;
    expect(plant.textContent).toContain("ต้นไม้กระถางสูง");
    expect(plant.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,plant-tall");
    expect(plant.getAttribute("draggable")).toBe("true");
  });

  it("falls back to an icon when no picture can be drawn", () => {
    const { p } = mount();
    const card = p.el.querySelector('[data-model="sofa"]')!;
    expect(card.querySelector("img")).toBeNull();
    expect(card.querySelector("svg")).not.toBeNull();
  });

  it("filters by typing Thai or English, and by category tab", () => {
    const { p, cards, type } = mount();
    type("ต้นไม้");
    expect(cards()).toEqual(["plant-tall", "plant-desk", "plant-hanging", "planter-box"]);
    type("sofa");
    expect(cards()).toEqual(["sofa"]);
    type("");
    const tab = p.el.querySelector<HTMLButtonElement>('[data-cat="seating"]')!;
    tab.click();
    expect(tab.getAttribute("aria-pressed")).toBe("true");
    expect(cards()).toEqual(["chair-office", "sofa", "chair-guest"]);
    type("zzz");
    expect(cards()).toEqual([]);
    expect(p.el.querySelector("[data-empty]")?.textContent).toContain("ไม่พบ");
    p.el.querySelector<HTMLButtonElement>('[data-cat=""]')!.click();
    type("โซฟา");
    expect(cards()).toEqual(["sofa"]);
  });

  it("click adds the item; dragging carries its id", () => {
    const { p, onAdd, onDrag } = mount();
    const card = p.el.querySelector<HTMLButtonElement>('[data-model="locker"]')!;
    card.click();
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: "locker" }));
    const data = new Map<string, string>();
    const ev = new Event("dragstart", { bubbles: true }) as DragEvent;
    Object.defineProperty(ev, "dataTransfer", { value: { setData: (k: string, v: string) => data.set(k, v), effectAllowed: "" } });
    card.dispatchEvent(ev);
    expect(data.get(DECOR_MIME)).toBe("locker");
    expect(onDrag).toHaveBeenLastCalledWith(expect.objectContaining({ id: "locker" }));
    card.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(onDrag).toHaveBeenLastCalledWith(null);
  });

  it("Escape in the search box clears it first", () => {
    const { p, cards, type } = mount();
    type("sofa");
    p.el.querySelector("#decor-q")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(cards()).toHaveLength(CATALOG.length);
  });
});
