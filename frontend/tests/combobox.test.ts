import { afterEach, describe, expect, it, vi } from "vitest";
import type { Department } from "../src/api/assets";
import { combobox } from "../src/ui/kit/combobox";
import { unitFields } from "../src/ui/unit-fields";

afterEach(() => { document.body.replaceChildren(); });

const OPTS = [{ value: "a", label: "ฝ่ายบริหาร (AD)" }, { value: "c", label: "ฝ่ายสนับสนุนองค์กร (CS)" }, { value: "i", label: "ฝ่ายตรวจสอบภายใน (IA)" }];
const key = (el: HTMLElement, k: string) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
const type = (input: HTMLInputElement, v: string) => { input.value = v; input.dispatchEvent(new Event("input")); };
const shown = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("[role=option]")].map((o) => o.textContent);

describe("combobox (ui/kit)", () => {
  function mount(onPick = vi.fn()) {
    const c = combobox({ name: "division", label: "ฝ่าย", options: () => OPTS, onPick });
    document.body.append(c.el);
    return { c, input: c.el.querySelector<HTMLInputElement>("input[role=combobox]")!, list: c.el.querySelector<HTMLElement>("[role=listbox]")!, onPick };
  }

  it("suggests by any part of the code or the Thai name, any case", () => {
    const { input, list } = mount();
    type(input, "สนับ");
    expect(shown(list)).toEqual(["ฝ่ายสนับสนุนองค์กร (CS)"]);
    type(input, "ia");
    expect(shown(list)).toEqual(["ฝ่ายตรวจสอบภายใน (IA)"]);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    type(input, "zzz");
    expect(shown(list)).toEqual([]);
    expect(list.textContent).toContain("ไม่พบ");
  });

  it("moves with the arrows, picks with Enter (not submitting the form), closes with Esc", () => {
    const { c, input, list, onPick } = mount();
    type(input, "ฝ่าย");
    key(input, "ArrowDown");
    key(input, "ArrowDown");
    const active = input.getAttribute("aria-activedescendant")!;
    expect(list.querySelector(`#${active}`)?.textContent).toBe("ฝ่ายสนับสนุนองค์กร (CS)");
    expect(key(input, "Enter").defaultPrevented).toBe(true);
    expect([c.value, input.value, onPick.mock.calls[0]?.[0]]).toEqual(["c", "ฝ่ายสนับสนุนองค์กร (CS)", "c"]);
    expect(input.getAttribute("aria-expanded")).toBe("false");
    type(input, "ฝ่าย");
    const esc = key(input, "Escape");
    expect([esc.defaultPrevented, list.hidden]).toEqual([true, true]); // the dialog around it stays open
  });

  it("picks with the mouse; clearing the text clears the value, other text goes back to the pick", () => {
    const { c, input, list, onPick } = mount();
    type(input, "ad");
    list.querySelector<HTMLElement>("[role=option]")!.click();
    expect(c.value).toBe("a");
    type(input, "");
    input.dispatchEvent(new Event("blur"));
    expect([c.value, onPick.mock.calls.at(-1)?.[0]]).toEqual([null, null]);
    c.set("i");
    type(input, "อะไรก็ได้");
    input.dispatchEvent(new Event("blur"));
    expect([c.value, input.value]).toEqual(["i", "ฝ่ายตรวจสอบภายใน (IA)"]);
  });
});

const dep = (id: string, code: string, name: string, kind: Department["kind"], parent_id: string | null = null): Department =>
  ({ id, code, name, kind, parent_id, sort: 0, version: 1 });
const DEPTS = [
  dep("ad", "AD", "ฝ่ายบริหาร", "division"), dep("cs", "CS", "ฝ่ายสนับสนุนองค์กร", "division"),
  dep("it", "IT", "แผนกเทคโนโลยีสารสนเทศ", "department", "cs"), dep("hr", "HR", "แผนกทรัพยากรบุคคล", "department", "cs"),
  dep("en", "EN", "แผนกวิศวกรรม", "department", "op"), dep("op", "OP", "ฝ่ายปฏิบัติการ", "division"),
];

describe("ฝ่าย + แผนก in the employee dialog (q-emp-unit-pick)", () => {
  function mount(current: string | null = null) {
    const u = unitFields(DEPTS, current);
    document.body.append(u.division.el, u.department.el);
    const inputs = [u.division, u.department].map((c) => c.el.querySelector<HTMLInputElement>("input")!);
    return { u, div: inputs[0]!, dept: inputs[1]! };
  }

  it("offers divisions in ฝ่าย and departments in แผนก", () => {
    const { div, dept, u } = mount();
    type(div, "");
    expect(shown(u.division.el)).toEqual(["ฝ่ายบริหาร (AD)", "ฝ่ายสนับสนุนองค์กร (CS)", "ฝ่ายปฏิบัติการ (OP)"]);
    type(dept, "แผนก");
    expect(shown(u.department.el)).toHaveLength(3);
  });

  it("picking a แผนก fills its ฝ่าย; the unit saved is the แผนก", () => {
    const { u, dept } = mount();
    type(dept, "IT");
    key(dept, "ArrowDown");
    key(dept, "Enter");
    expect([u.division.value, u.department.value, u.value()]).toEqual(["cs", "it", "it"]);
  });

  it("picking a ฝ่าย keeps only its departments and drops a แผนก from elsewhere; a ฝ่าย alone is saved as the unit", () => {
    const { u, dept } = mount("en");
    expect([u.division.value, u.department.value]).toEqual(["op", "en"]);
    u.division.set("cs", true);
    expect(u.department.value).toBeNull();
    type(dept, "");
    expect(shown(u.department.el)).toEqual(["แผนกเทคโนโลยีสารสนเทศ (IT)", "แผนกทรัพยากรบุคคล (HR)"]);
    expect(u.value()).toBe("cs");
    u.division.set("ad", true);
    expect(u.value()).toBe("ad"); // AD has no departments: the person sits on the division
  });

  it("an existing person on a ฝ่าย fills only ฝ่าย; nobody's unit is nothing", () => {
    expect([mount("ad").u.division.value, mount("ad").u.department.value]).toEqual(["ad", null]);
    expect(mount(null).u.value()).toBeNull();
  });
});

describe("combobox with free text (q-asset-holder)", () => {
  function mount(onPick = vi.fn()) {
    const c = combobox({ name: "holder", label: "ผู้ดูแล", options: () => OPTS, onPick, allowFree: true });
    document.body.append(c.el);
    return { c, input: c.el.querySelector<HTMLInputElement>("input[role=combobox]")!, onPick };
  }

  it("keeps a name that is not in the list as text, with no value", () => {
    const { c, input } = mount();
    type(input, "ห้องประชุม 2");
    input.dispatchEvent(new Event("blur"));
    expect([c.value, c.text, input.value]).toEqual([null, "ห้องประชุม 2", "ห้องประชุม 2"]);
  });

  it("a pick gives a value; typing over it afterwards drops the value but keeps the words", () => {
    const { c, input, onPick } = mount();
    type(input, "ad");
    key(input, "ArrowDown");
    key(input, "Enter");
    expect([c.value, c.text]).toEqual(["a", "ฝ่ายบริหาร (AD)"]);
    type(input, "คนนอก");
    input.dispatchEvent(new Event("blur"));
    expect([c.value, c.text, onPick.mock.calls.at(-1)?.[0]]).toEqual([null, "คนนอก", null]);
  });

  it("starts from text already saved", () => {
    const { c, input } = mount();
    c.setText("ผู้รับเหมา");
    expect([c.value, input.value]).toEqual([null, "ผู้รับเหมา"]);
    input.dispatchEvent(new Event("blur"));
    expect(c.text).toBe("ผู้รับเหมา");
  });
});
