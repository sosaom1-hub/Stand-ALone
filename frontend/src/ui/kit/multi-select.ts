/**
 * Pick several from a list (q-asset-type-filter): a button that says how many are picked ("ประเภท · 3"), opening
 * a checkbox list with a search box, "เลือกทั้งหมด" (what the search shows) and "ล้าง". Every tick calls onChange.
 * Options with a `group` sit under its heading, each group with its own select all / clear (q-type-category).
 */
import { h } from "../../lib/dom";

export interface MultiOption { value: string; label: string; group?: string }
export interface MultiSelect { el: HTMLDetailsElement; readonly value: string[]; set(values: string[]): void; setOptions(options: MultiOption[]): void }

// `empty`: the summary with nothing ticked (a filter: "ทั้งหมด"; a requirement list: "ไม่บังคับ")
export function multiSelect(o: { name: string; label: string; empty?: string; onChange: (values: string[]) => void }): MultiSelect {
  let picked = new Set<string>();
  let options: MultiOption[] = [];
  const n = h("span", { class: "k-multi-n" });
  const summary = h("summary", { class: "k-control k-multi-btn", "aria-label": o.label });
  const find = h("input", { type: "search", class: "k-control", placeholder: "ค้นหา", "aria-label": `ค้นหา${o.label}`, autocomplete: "off" }) as HTMLInputElement;
  const body = h("div", { class: "k-multi-body" });
  const act = (key: string, label: string, run: () => void) => {
    const b = h("button", { type: "button", class: "k-multi-act", "data-act": key }, label);
    b.addEventListener("click", run);
    return b;
  };
  const shown = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].filter((b) => !b.closest("label")?.hidden);
  const el = h("details", { class: "k-multi", "data-name": o.name }, summary,
    h("div", { class: "k-multi-pop" }, find,
      h("div", { class: "k-multi-acts" },
        act("all", "เลือกทั้งหมด", () => { for (const b of shown(body)) picked.add(b.value); changed(); }),
        act("none", "ล้าง", () => { picked.clear(); changed(); })),
      body)) as HTMLDetailsElement;

  const value = () => options.map((x) => x.value).filter((v) => picked.has(v)); // in list order
  function paint(): void {
    for (const b of body.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) b.checked = picked.has(b.value);
    n.textContent = String(picked.size);
    summary.replaceChildren(...(picked.size ? [`${o.label} · `, n] : [`${o.label}: ${o.empty ?? "ทั้งหมด"}`]));
  }
  function changed(): void { paint(); o.onChange(value()); }
  find.addEventListener("input", () => {
    const q = find.value.trim().toLowerCase();
    for (const l of body.querySelectorAll<HTMLLabelElement>("label")) l.hidden = !!q && !(l.textContent ?? "").toLowerCase().includes(q);
    for (const g of body.querySelectorAll<HTMLElement>(".k-multi-group")) g.hidden = !shown(g).length;
  });
  const list = (opts: MultiOption[]) => h("div", { class: "k-multi-list", role: "group", "aria-label": o.label }, ...opts.map((x) => {
    const b = h("input", { type: "checkbox", name: o.name, value: x.value }) as HTMLInputElement;
    b.addEventListener("change", () => { if (b.checked) picked.add(x.value); else picked.delete(x.value); changed(); });
    return h("label", { class: "k-multi-opt" }, b, h("span", {}, x.label));
  }));

  paint();
  return {
    el,
    get value() { return value(); },
    set(values) { picked = new Set(values); paint(); },
    setOptions(next) {
      options = next;
      const groups = [...new Set(next.map((x) => x.group ?? ""))];
      body.replaceChildren(...(groups.length === 1 && !groups[0] ? [list(next)] : groups.map((g) => {
        const mine = next.filter((x) => (x.group ?? "") === g);
        const box = h("section", { class: "k-multi-group" },
          h("div", { class: "k-multi-row" }, h("b", { class: "k-multi-head" }, g || "อื่น ๆ"),
            act("group", "เลือกทั้งกลุ่ม", () => {
              const vis = shown(box);
              const all = vis.every((b) => picked.has(b.value)); // all ticked: the same button clears the group
              for (const b of vis) if (all) picked.delete(b.value); else picked.add(b.value);
              changed();
            })),
          list(mine));
        return box;
      })));
      paint();
    },
  };
}
