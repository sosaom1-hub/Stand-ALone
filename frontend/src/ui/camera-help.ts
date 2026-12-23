/** The `?` popover that summarises the 3D view's mouse, trackpad, touch and keyboard controls. */
import { h } from "../lib/dom";
import { isTyping } from "../scene/camera";
import { isTopPanel } from "./kit/floating-panel";
import { icon } from "./kit/icon";

const ROWS: [keys: string[], what: string][] = [
  [["ลากซ้าย"], "หมุนมุมมอง"],
  [["ลากขวา", "ลากปุ่มกลาง", "Shift + ลาก"], "เลื่อนซ้าย-ขวา / หน้า-หลัง"],
  [["Trackpad สองนิ้ว"], "เลื่อน · บีบนิ้ว = ซูม"],
  [["ล้อเมาส์"], "ซูมเข้าหาตำแหน่งเคอร์เซอร์"],
  [["W A S D", "ลูกศร"], "เลื่อน"],
  [["Q / E"], "หมุนซ้าย / ขวา"],
  [["+ / −"], "ซูมเข้า / ออก"],
  [["ดับเบิลคลิก"], "บินไปโฟกัสจุดนั้น"],
  [["F"], "รีเซ็ตมุมมองให้พอดีชั้น"],
  [["มือถือ"], "1 นิ้วหมุน · 2 นิ้วเลื่อนและซูม"],
];

let seq = 0;

export function createCameraHelp(): { button: HTMLButtonElement; panel: HTMLElement; dispose: () => void } {
  const id = `cam-help-${++seq}`;
  const button = h("button", {
    type: "button", class: "tg", "aria-label": "วิธีควบคุมมุมมอง (?)", title: "วิธีควบคุมมุมมอง (?)",
    "aria-expanded": "false", "aria-controls": id,
  }, icon("help"));
  const close = h("button", { type: "button", class: "x", "aria-label": "ปิด" }, icon("x"));
  const panel = h("section", { class: "cam-help", id, role: "dialog", "aria-label": "วิธีควบคุมมุมมอง 3 มิติ", tabindex: "-1" },
    h("header", {}, h("b", {}, "ควบคุมมุมมอง"), h("span", { class: "tools" }, close)),
    h("dl", {}, ...ROWS.flatMap(([keys, what]) => [
      h("dt", {}, ...keys.flatMap((k, i) => [i ? h("span", { class: "or" }, "หรือ") : null, h("kbd", {}, k)])),
      h("dd", {}, what),
    ])),
    h("p", { class: "note" }, "ในโหมดจัดวาง การลากอุปกรณ์คือการย้าย ใช้ลากขวาหรือคีย์บอร์ดเพื่อเลื่อนมุมมอง"));
  panel.hidden = true;

  const set = (open: boolean, refocus = false) => {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (refocus) button.focus();
  };
  button.addEventListener("click", () => set(panel.hidden !== false));
  close.addEventListener("click", () => set(false, true));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && panel.hidden === false) {
      if (e.defaultPrevented || !isTopPanel(panel)) return; // another panel above took this Esc
      e.preventDefault();
      set(false, panel.contains(document.activeElement));
      return;
    }
    if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey || button.hidden || isTyping(e.target)) return;
    set(panel.hidden !== false);
  };
  window.addEventListener("keydown", onKey);
  return { button, panel, dispose: () => window.removeEventListener("keydown", onKey) };
}
