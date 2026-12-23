import { afterEach, describe, expect, it, vi } from "vitest";
import { multiSelect } from "../src/ui/kit/multi-select";

afterEach(() => document.body.replaceChildren());

const TYPES = [{ value: "pc", label: "คอมพิวเตอร์" }, { value: "switch", label: "Switch" }, { value: "ap", label: "Access Point" }];

describe("multiSelect (q-asset-type-filter)", () => {
  it("ticks several, searches inside the list, selects all shown, clears, and counts on the button", () => {
    const onChange = vi.fn();
    const m = multiSelect({ name: "type", label: "ประเภท", onChange });
    m.setOptions(TYPES);
    document.body.append(m.el);
    const boxes = () => [...m.el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    const summary = () => m.el.querySelector("summary")!.textContent;
    expect(boxes().map((b) => b.value)).toEqual(["pc", "switch", "ap"]);
    expect(summary()).toBe("ประเภท: ทั้งหมด");

    boxes()[0]!.click();
    boxes()[2]!.click();
    expect(onChange).toHaveBeenLastCalledWith(["pc", "ap"]);
    expect(m.value).toEqual(["pc", "ap"]);
    expect(m.el.querySelector(".k-multi-n")?.textContent).toBe("2");
    expect(summary()).toBe("ประเภท · 2");

    const find = m.el.querySelector<HTMLInputElement>("input[type=search]")!;
    find.value = "sw";
    find.dispatchEvent(new Event("input"));
    expect(boxes().filter((b) => !b.closest("label")!.hidden).map((b) => b.value)).toEqual(["switch"]);
    m.el.querySelector<HTMLButtonElement>("[data-act=all]")!.click(); // only what the search shows
    expect(onChange).toHaveBeenLastCalledWith(["pc", "switch", "ap"]);

    m.el.querySelector<HTMLButtonElement>("[data-act=none]")!.click();
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(summary()).toBe("ประเภท: ทั้งหมด");
  });

  it("set() shows a value from outside (the URL) without calling onChange", () => {
    const onChange = vi.fn();
    const m = multiSelect({ name: "type", label: "ประเภท", onChange });
    m.set(["switch"]);
    m.setOptions(TYPES); // options that come later keep the ticks
    expect([...m.el.querySelectorAll<HTMLInputElement>("input:checked")].map((b) => b.value)).toEqual(["switch"]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("groups options under their heading, each group with its own select all (q-type-category)", () => {
    const onChange = vi.fn();
    const m = multiSelect({ name: "type", label: "ประเภท", onChange });
    m.setOptions([
      { value: "switch", label: "สวิตช์", group: "เครือข่าย" }, { value: "pc", label: "PC", group: "คอมพิวเตอร์" },
      { value: "router", label: "เราเตอร์", group: "เครือข่าย" },
    ]);
    const groups = [...m.el.querySelectorAll<HTMLElement>(".k-multi-group")];
    expect(groups.map((g) => g.querySelector(".k-multi-head")?.textContent)).toEqual(["เครือข่าย", "คอมพิวเตอร์"]);
    expect([...groups[0]!.querySelectorAll<HTMLInputElement>("input")].map((b) => b.value)).toEqual(["switch", "router"]);
    groups[0]!.querySelector<HTMLButtonElement>("[data-act=group]")!.click();
    expect(onChange).toHaveBeenLastCalledWith(["switch", "router"]);
    groups[0]!.querySelector<HTMLButtonElement>("[data-act=group]")!.click(); // all ticked: the button clears the group
    expect(onChange).toHaveBeenLastCalledWith([]);
    const find = m.el.querySelector<HTMLInputElement>("input[type=search]")!;
    find.value = "pc";
    find.dispatchEvent(new Event("input"));
    expect(groups.map((g) => g.hidden)).toEqual([true, false]); // a group with nothing shown hides
  });
});

