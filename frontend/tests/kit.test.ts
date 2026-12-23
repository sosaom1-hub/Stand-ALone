import { describe, expect, it, vi } from "vitest";
import { button, checkFields, emptyState, field, iconButton, segmented, skeleton } from "../src/ui/kit";
import { ICONS, icon } from "../src/ui/kit/icon";

describe("icon()", () => {
  it("builds a Lucide SVG with the system stroke, hidden from screen readers", () => {
    const svg = icon("server");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("stroke-width")).toBe("1.75");
    expect(svg.getAttribute("width")).toBe("16");
    expect(svg.classList.contains("i")).toBe(true);
    expect(svg.childElementCount).toBeGreaterThan(0);
  });

  it("can carry a label and size", () => {
    const svg = icon("bell", { size: 20, label: "แจ้งเตือน" });
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("แจ้งเตือน");
    expect(svg.getAttribute("width")).toBe("20");
  });

  it("knows every icon name it advertises", () => {
    for (const name of Object.keys(ICONS)) expect(() => icon(name as keyof typeof ICONS)).not.toThrow();
  });
});

describe("button()", () => {
  it("renders variant, icon and label; clicks go through", () => {
    const fn = vi.fn();
    const b = button({ label: "บันทึก", icon: "check", variant: "primary", onClick: fn });
    expect(b.type).toBe("button");
    expect(b.className).toContain("k-btn");
    expect(b.dataset["variant"]).toBe("primary");
    expect(b.querySelector("svg")).not.toBeNull();
    expect(b.textContent).toBe("บันทึก");
    b.click();
    expect(fn).toHaveBeenCalledOnce();
  });

  it("loading state disables, announces busy and blocks clicks", () => {
    const fn = vi.fn();
    const b = button({ label: "บันทึก", onClick: fn });
    b.setLoading(true);
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-busy")).toBe("true");
    b.click();
    expect(fn).not.toHaveBeenCalled();
    b.setLoading(false);
    expect(b.disabled).toBe(false);
    expect(b.hasAttribute("aria-busy")).toBe(false);
  });

  it("submit buttons and disabled start", () => {
    const b = button({ label: "ส่ง", type: "submit", disabled: true });
    expect(b.type).toBe("submit");
    expect(b.disabled).toBe(true);
  });
});

describe("iconButton()", () => {
  it("always has an accessible name and a tooltip", () => {
    const b = iconButton({ icon: "x", label: "ปิด" });
    expect(b.getAttribute("aria-label")).toBe("ปิด");
    expect(b.title).toBe("ปิด");
    expect(b.textContent).toBe("");
  });

  it("toggle buttons expose pressed state", () => {
    const b = iconButton({ icon: "tag", label: "ป้ายชื่อ", pressed: false });
    expect(b.getAttribute("aria-pressed")).toBe("false");
    b.setPressed(true);
    expect(b.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("segmented()", () => {
  const make = (onChange = vi.fn()) =>
    segmented({ label: "มุมมอง", value: "3d", onChange, options: [{ value: "3d", label: "3D" }, { value: "2d", label: "2D" }] });

  it("marks the current option and switches on click", () => {
    const onChange = vi.fn();
    const s = make(onChange);
    expect(s.el.getAttribute("role")).toBe("radiogroup");
    expect(s.el.getAttribute("aria-label")).toBe("มุมมอง");
    const [a, b] = [...s.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    expect(a!.getAttribute("aria-checked")).toBe("true");
    expect(a!.tabIndex).toBe(0);
    expect(b!.tabIndex).toBe(-1);
    b!.click();
    expect(onChange).toHaveBeenCalledWith("2d");
    expect(b!.getAttribute("aria-checked")).toBe("true");
  });

  it("arrow keys move the choice", () => {
    const onChange = vi.fn();
    const s = make(onChange);
    document.body.append(s.el);
    const a = s.el.querySelector<HTMLButtonElement>("[role=radio]")!;
    a.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(onChange).toHaveBeenCalledWith("2d");
    expect(document.activeElement?.textContent).toBe("2D");
    s.el.remove();
  });

  it("set() changes the value without firing onChange", () => {
    const onChange = vi.fn();
    const s = make(onChange);
    s.set("2d");
    expect(s.el.querySelector("[aria-checked=true]")?.textContent).toBe("2D");
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("field()", () => {
  it("links label, hint and error to the control", () => {
    const input = document.createElement("input");
    const f = field({ label: "ชื่ออุปกรณ์", control: input, hint: "เช่น SW-01" });
    expect(f.el.querySelector("label")?.htmlFor).toBe(input.id);
    expect(input.getAttribute("aria-describedby")).toContain(f.el.querySelector(".k-hint")!.id);
    f.setError("กรุณาใส่ชื่อ");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const err = f.el.querySelector(".k-error")!;
    expect(err.textContent).toBe("กรุณาใส่ชื่อ");
    expect(input.getAttribute("aria-describedby")).toContain(err.id);
    f.setError(null);
    expect(input.hasAttribute("aria-invalid")).toBe(false);
  });
});

describe("field({ required }) and checkFields() (UX.46/UX.55)", () => {
  it("marks the label with * and says จำเป็น to a screen reader", () => {
    const f = field({ label: "ชื่อ", control: document.createElement("input"), required: true });
    const label = f.el.querySelector("label")!;
    expect(label.querySelector(".k-req")?.textContent).toBe("*");
    expect(label.querySelector(".k-req")?.getAttribute("aria-hidden")).toBe("true");
    expect(label.querySelector(".sr-only")?.textContent).toContain("จำเป็น");
    expect(f.control.required).toBe(true);
    expect(field({ label: "รุ่น", control: document.createElement("input") }).el.querySelector(".k-req")).toBeNull();
  });

  it("puts a Thai message under each empty field, focuses the first, and clears it once filled", () => {
    const type = document.createElement("select");
    type.append(new Option("— เลือก —", ""), new Option("PC", "pc"));
    const a = field({ label: "ประเภท", control: type, required: true });
    const b = field({ label: "ชื่อ", control: document.createElement("input"), required: true });
    const c = field({ label: "รุ่น", control: document.createElement("input") });
    document.body.append(a.el, b.el, c.el);
    (b.control as HTMLInputElement).value = "   ";
    expect(checkFields([a, b, c])).toBe(false);
    expect(a.el.querySelector(".k-error")?.textContent).toBe("ต้องเลือกประเภท");
    expect(b.el.querySelector(".k-error")?.textContent).toBe("ต้องระบุชื่อ");
    expect(c.el.querySelector(".k-error")?.hasAttribute("hidden")).toBe(true);
    expect(document.activeElement).toBe(type);
    type.value = "pc";
    type.dispatchEvent(new Event("change"));
    expect(type.hasAttribute("aria-invalid")).toBe(false);
    (b.control as HTMLInputElement).value = "จอ";
    b.control.dispatchEvent(new Event("input"));
    expect(checkFields([a, b, c])).toBe(true);
    expect(b.el.querySelector(".k-error")?.hasAttribute("hidden")).toBe(true);
  });
});

describe("emptyState() and skeleton()", () => {
  it("empty state teaches the next step", () => {
    const action = vi.fn();
    const e = emptyState({ icon: "map", title: "ยังไม่มีผังชั้น", body: "อัปโหลดแบบแปลนเพื่อเริ่ม", action: { label: "อัปโหลด", onClick: action } });
    expect(e.querySelector("h3")?.textContent).toBe("ยังไม่มีผังชั้น");
    e.querySelector("button")!.click();
    expect(action).toHaveBeenCalled();
  });

  it("skeleton is decorative and busy", () => {
    const s = skeleton(3);
    expect(s.getAttribute("aria-busy")).toBe("true");
    expect(s.querySelectorAll(".k-skel-line").length).toBe(3);
  });

  it("never parses user text as HTML", () => {
    const e = emptyState({ icon: "map", title: "<img src=x onerror=alert(1)>", body: "" });
    expect(e.querySelector("img")).toBeNull();
  });
});
