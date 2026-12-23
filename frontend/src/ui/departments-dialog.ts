/**
 * "หน่วยงาน": the departments a device can belong to (asset form, filters, reports). Add, rename, delete.
 * A unit with devices or units under it cannot be deleted — the API says why and the message is shown as is.
 */
import { type Department, assetsApi } from "../api/assets";
import { errText } from "../api/client";
import { h } from "../lib/dom";
import { button } from "./kit";
import { dialog } from "./kit/dialog";

export function openDepartments(o: { onChange?: () => void } = {}): HTMLDialogElement {
  const err = h("p", { class: "err", role: "alert" });
  const list = h("div", { class: "dep-rows", "data-departments": "" }, h("p", { class: "note" }, "กำลังโหลด…"));
  const code = h("input", { name: "code", class: "k-control", maxlength: "32", placeholder: "รหัส เช่น ACC", "aria-label": "รหัสหน่วยงาน" }) as HTMLInputElement;
  const name = h("input", { name: "name", class: "k-control", maxlength: "128", placeholder: "ชื่อ เช่น บัญชี", "aria-label": "ชื่อหน่วยงาน" }) as HTMLInputElement;
  const add = h("form", { class: "dep-add row", "data-act": "add-department" }, code, name,
    button({ label: "เพิ่ม", icon: "plus", size: "sm", variant: "primary", type: "submit" }));

  async function load(): Promise<void> {
    try {
      const rows = await assetsApi.departments();
      list.replaceChildren(...(rows.length ? rows.map(row) : [h("p", { class: "note" }, "ยังไม่มีหน่วยงาน")]));
    } catch (e) { err.textContent = errText(e, "โหลดหน่วยงานไม่ได้"); }
  }
  const changed = async () => { err.textContent = ""; await load(); o.onChange?.(); };

  function row(d: Department): HTMLElement {
    const input = h("input", { class: "k-control", value: d.name, maxlength: "128", "aria-label": `ชื่อหน่วยงาน ${d.code}` }) as HTMLInputElement;
    const save = button({ label: "บันทึก", size: "sm", variant: "secondary", onClick: async () => {
      const next = input.value.trim();
      if (!next || next === d.name) return;
      try { await assetsApi.updateDepartment(d.id, { version: d.version, name: next }); await changed(); }
      catch (e) { err.textContent = errText(e); }
    } });
    const del = button({ label: "ลบ", icon: "trash", size: "sm", variant: "ghost", onClick: async () => {
      if (!window.confirm(`ลบหน่วยงาน ${d.code} · ${d.name}?`)) return;
      try { await assetsApi.deleteDepartment(d.id); await changed(); } catch (e) { err.textContent = errText(e); }
    } });
    save.dataset["act"] = "save-department";
    del.dataset["act"] = "delete-department";
    return h("div", { class: "dep-row row", "data-department": d.code }, h("b", { class: "mono" }, d.code), input, save, del);
  }

  add.addEventListener("submit", async (e) => {
    e.preventDefault();
    const c = code.value.trim(), n = name.value.trim();
    if (!/^\S+$/.test(c) || !n) { err.textContent = "ใส่รหัส (ไม่มีช่องว่าง) และชื่อหน่วยงาน"; return; }
    try { await assetsApi.createDepartment({ code: c, name: n }); code.value = ""; name.value = ""; await changed(); }
    catch (er) { err.textContent = errText(er); }
  });

  void load();
  return dialog("หน่วยงาน", [h("p", { class: "note" }, "หน่วยงานที่อุปกรณ์สังกัด ใช้ในฟอร์มอุปกรณ์ ตัวกรอง และรายงาน"), add, list, err], []);
}
