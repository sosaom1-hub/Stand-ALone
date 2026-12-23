/**
 * A table of records with sortable headers, row selection, in-place editing and per-user column layout
 *. It shows what it is given and reports what the user did; loading, saving and conflicts are
 * the page's job. Cell text always goes in as text.
 *
 * Keyboard: rows and editable cells are focusable (one Tab stop for the table, arrows move).
 * Enter on a row opens it, Enter / F2 on a cell edits it; in the editor Enter or Tab saves, Esc cancels.
 */
import { h } from "../../lib/dom";
import { icon } from "./icon";

export interface Column<T> {
  key: string;
  label: string;
  cell: (row: T) => Node | string;
  /** API sort key; no key = not sortable */
  sort?: string;
  edit?: {
    kind: "text" | "select" | "date";
    value: (row: T) => string;
    options?: [value: string, label: string][];
    /** message when the value can't be sent */
    validate?: (v: string) => string | null;
  };
  class?: string;
}

interface Layout { order: string[]; hidden: string[] }
const OPEN_DELAY = 220; // a click opens the row unless a double click (= edit) follows

export function createDataTable<T extends { id: string }>(o: {
  columns: Column<T>[];
  storageKey: string;
  label: string;
  canEdit: boolean;
  /** hidden until the user picks columns themselves */
  defaultHidden?: string[];
  onSort: (sort: string) => void;
  onOpen: (row: T) => void;
  onEdit: (row: T, key: string, value: string) => Promise<void>;
  onSelect?: (ids: Set<string>) => void;
}) {
  const byKey = new Map(o.columns.map((c) => [c.key, c]));
  let layout = loadLayout();
  let rows: T[] = [];
  let sort = "";
  const sel = new Set<string>();
  let openTimer = 0;

  const table = h("table", { class: "k-table" }, h("caption", { class: "sr-only" }, o.label));
  const thead = h("thead");
  const tbody = h("tbody");
  table.append(thead, tbody);
  const el = h("div", { class: "k-table-wrap" }, table);

  function loadLayout(): Layout {
    const keys = o.columns.map((c) => c.key);
    try {
      const v = JSON.parse(localStorage.getItem(o.storageKey) ?? "null") as Partial<Layout> | null ?? { hidden: o.defaultHidden ?? [] };
      const order = (Array.isArray(v?.order) ? v.order : []).filter((k): k is string => typeof k === "string" && keys.includes(k));
      const hidden = (Array.isArray(v?.hidden) ? v.hidden : []).filter((k): k is string => typeof k === "string" && keys.includes(k));
      return { order: [...order, ...keys.filter((k) => !order.includes(k))], hidden };
    } catch {
      return { order: keys, hidden: o.defaultHidden ?? [] };
    }
  }
  function saveLayout(): void {
    try { localStorage.setItem(o.storageKey, JSON.stringify(layout)); } catch { /* private mode */ }
  }
  const visible = (): Column<T>[] =>
    layout.order.filter((k) => !layout.hidden.includes(k)).map((k) => byKey.get(k)).filter((c): c is Column<T> => !!c);
  const editable = (c: Column<T>) => o.canEdit && !!c.edit;

  // ---- header
  function renderHead(): void {
    const all = h("input", { type: "checkbox", "aria-label": "เลือกทุกแถวในหน้านี้" });
    all.checked = rows.length > 0 && rows.every((r) => sel.has(r.id));
    all.indeterminate = !all.checked && rows.some((r) => sel.has(r.id));
    all.addEventListener("click", () => {
      const on = !rows.every((r) => sel.has(r.id));
      for (const r of rows) { if (on) sel.add(r.id); else sel.delete(r.id); }
      paintSelection();
      o.onSelect?.(new Set(sel));
    });
    thead.replaceChildren(h("tr", {}, h("th", { class: "sel", scope: "col" }, h("label", { class: "k-tap" }, all)), ...visible().map((c) => {
      const th = h("th", { scope: "col", "data-col": c.key, class: c.class });
      if (!c.sort) { th.textContent = c.label; return th; }
      const on = sort.replace(/^-/, "") === c.sort;
      const desc = sort.startsWith("-");
      if (on) th.setAttribute("aria-sort", desc ? "descending" : "ascending");
      const b = h("button", { type: "button", class: "k-sort" }, c.label,
        on ? icon(desc ? "chevron-down" : "chevron-up", { size: 14 }) : null);
      b.addEventListener("click", () => o.onSort(on && !desc ? "-" + c.sort : c.sort ?? ""));
      th.append(b);
      return th;
    })));
  }

  // ---- body
  function renderBody(): void {
    tbody.replaceChildren(...rows.map((r, i) => {
      const tr = h("tr", { "data-id": r.id, tabindex: i === 0 ? "0" : "-1" });
      const box = h("input", { type: "checkbox", "aria-label": "เลือกแถวนี้" });
      box.checked = sel.has(r.id);
      box.addEventListener("click", (e) => {
        e.stopPropagation();
        if (box.checked) sel.add(r.id); else sel.delete(r.id);
        paintSelection();
        o.onSelect?.(new Set(sel));
      });
      tr.append(h("td", { class: "sel" }, h("label", { class: "k-tap" }, box)), ...visible().map((c) => {
        const td = h("td", { "data-col": c.key, "data-label": c.label, class: c.class }); // data-label: the phone's card
        td.append(c.cell(r));
        if (editable(c)) { td.classList.add("editable"); td.tabIndex = -1; td.title = "ดับเบิลคลิกหรือกด Enter เพื่อแก้"; }
        return td;
      }));
      tr.classList.toggle("selected", sel.has(r.id));
      return tr;
    }));
  }
  function paintSelection(): void {
    for (const tr of tbody.querySelectorAll<HTMLElement>("tr[data-id]")) {
      const on = sel.has(tr.dataset["id"] ?? "");
      tr.classList.toggle("selected", on);
      const box = tr.querySelector<HTMLInputElement>("td.sel input");
      if (box) box.checked = on;
    }
    renderHead();
  }
  const rowOf = (tr: Element | null) => rows.find((r) => r.id === (tr as HTMLElement | null)?.dataset["id"]);

  // ---- editing
  function startEdit(td: HTMLElement): void {
    const tr = td.closest("tr");
    const row = rowOf(tr);
    const col = byKey.get(td.dataset["col"] ?? "");
    if (!row || !col?.edit || !editable(col) || td.classList.contains("editing")) return;
    const before = col.edit.value(row);
    const control: HTMLInputElement | HTMLSelectElement = col.edit.kind === "select"
      ? h("select", { class: "k-cell-input", "aria-label": col.label },
        ...(col.edit.options ?? []).map(([v, l]) => h("option", { value: v, selected: v === before }, l)))
      : h("input", { class: "k-cell-input", type: col.edit.kind === "date" ? "date" : "text", "aria-label": col.label });
    control.value = before;
    const err = h("small", { class: "k-cell-err", role: "alert" });
    td.classList.add("editing");
    td.replaceChildren(control, err);
    control.focus();
    if (control instanceof HTMLInputElement) control.select();
    let done = false;
    const restore = () => { done = true; td.classList.remove("editing"); td.replaceChildren(col.cell(row)); };
    const commit = (): boolean => {
      if (done) return true;
      const v = control instanceof HTMLInputElement ? control.value.trim() : control.value;
      if (v === before) { restore(); return true; }
      const bad = col.edit?.validate?.(v) ?? null;
      if (bad) {
        err.textContent = bad;
        control.setAttribute("aria-invalid", "true");
        return false;
      }
      restore();
      td.classList.add("saving");
      void o.onEdit(row, col.key, v).finally(() => td.classList.remove("saving"));
      return true;
    };
    control.addEventListener("keydown", (e) => {
      const k = e as KeyboardEvent;
      if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); restore(); td.focus(); return; }
      if (k.key === "Enter") { k.preventDefault(); k.stopPropagation(); if (commit()) td.focus(); return; }
      if (k.key === "Tab") {
        k.preventDefault();
        if (!commit()) return;
        const cells = [...tbody.querySelectorAll<HTMLElement>("td.editable")];
        const next = cells[cells.indexOf(td) + (k.shiftKey ? -1 : 1)];
        (next ?? td).focus();
      }
    });
    control.addEventListener("blur", () => { if (!done) commit(); });
  }

  tbody.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, select, button, a, label, .editing")) return;
    const row = rowOf(t.closest("tr[data-id]"));
    if (!row) return;
    clearTimeout(openTimer);
    openTimer = window.setTimeout(() => o.onOpen(row), OPEN_DELAY);
  });
  tbody.addEventListener("dblclick", (e) => {
    const td = (e.target as HTMLElement).closest<HTMLElement>("td.editable");
    if (!td) return;
    clearTimeout(openTimer);
    startEdit(td);
  });
  tbody.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest(".editing") || t instanceof HTMLInputElement) return;
    const tr = t.closest<HTMLElement>("tr[data-id]");
    if (!tr) return;
    const move = (to: HTMLElement | null | undefined) => {
      if (!to) return;
      e.preventDefault();
      for (const r of tbody.querySelectorAll<HTMLElement>("tr[data-id]")) r.tabIndex = -1;
      (to.closest<HTMLElement>("tr[data-id]") ?? to).tabIndex = 0;
      to.focus();
    };
    const cells = [...tr.querySelectorAll<HTMLElement>("td.editable")];
    const isCell = t.matches("td.editable");
    const sibRow = (d: number) => (d > 0 ? tr.nextElementSibling : tr.previousElementSibling) as HTMLElement | null;
    const sameCol = (r: HTMLElement | null) => (isCell && r ? r.querySelector<HTMLElement>(`td[data-col="${t.dataset["col"] ?? ""}"]`) : r);
    switch (e.key) {
      case "Enter":
      case "F2":
        e.preventDefault();
        if (isCell) startEdit(t);
        else if (e.key === "Enter") { const r = rowOf(tr); if (r) o.onOpen(r); }
        return;
      case "ArrowDown": move(sameCol(sibRow(1)?.matches("tr[data-id]") ? sibRow(1) : null)); return;
      case "ArrowUp": move(sameCol(sibRow(-1)?.matches("tr[data-id]") ? sibRow(-1) : null)); return;
      case "ArrowRight": move(isCell ? cells[cells.indexOf(t) + 1] : cells[0]); return;
      case "ArrowLeft": move(isCell ? cells[cells.indexOf(t) - 1] ?? tr : null); return;
    }
  });

  function render(): void { renderHead(); renderBody(); }

  // ---- column settings (a small popover the page places in its toolbar)
  const colList = h("ul", { class: "k-cols-list" });
  function renderColList(): void {
    colList.replaceChildren(...layout.order.map((k, i) => {
      const c = byKey.get(k);
      if (!c) return h("li");
      const box = h("input", { type: "checkbox", id: `col-${o.storageKey}-${k}` });
      box.checked = !layout.hidden.includes(k);
      box.addEventListener("change", () => api.setColumnHidden(k, !box.checked));
      const up = h("button", { type: "button", class: "fp-btn", "aria-label": `เลื่อน ${c.label} ขึ้น`, disabled: i === 0 }, icon("chevron-up", { size: 14 }));
      const down = h("button", { type: "button", class: "fp-btn", "aria-label": `เลื่อน ${c.label} ลง`, disabled: i === layout.order.length - 1 }, icon("chevron-down", { size: 14 }));
      up.addEventListener("click", () => api.moveColumn(k, -1));
      down.addEventListener("click", () => api.moveColumn(k, 1));
      return h("li", { "data-col": k }, box, h("label", { for: box.id }, c.label), up, down);
    }));
  }
  const columnsMenu = h("details", { class: "k-cols" },
    h("summary", { class: "k-btn", "data-variant": "ghost", "data-size": "sm" }, icon("columns"), h("span", { class: "k-btn-label" }, "เลือกคอลัมน์")),
    h("div", { class: "k-cols-pop" }, colList));

  const api = {
    el,
    columnsMenu,
    setRows(next: T[], nextSort: string): void {
      rows = next;
      sort = nextSort;
      const ids = new Set(next.map((r) => r.id));
      for (const id of [...sel]) if (!ids.has(id)) sel.delete(id);
      render();
    },
    selected: () => new Set(sel),
    /** the columns on screen, in order (exports use the same) */
    visibleKeys: () => visible().map((c) => c.key),
    clearSelection(): void { sel.clear(); paintSelection(); o.onSelect?.(new Set(sel)); },
    setColumnHidden(k: string, hide: boolean): void {
      layout.hidden = hide ? [...new Set([...layout.hidden, k])] : layout.hidden.filter((x) => x !== k);
      saveLayout(); render(); renderColList();
    },
    moveColumn(k: string, d: -1 | 1): void {
      const i = layout.order.indexOf(k), j = i + d;
      if (i < 0 || j < 0 || j >= layout.order.length) return;
      const order = [...layout.order];
      [order[i], order[j]] = [order[j] ?? k, order[i] ?? k];
      layout = { ...layout, order };
      saveLayout(); render(); renderColList();
    },
    /** a note under a row: a conflict to resolve, an error; null clears it */
    markRow(id: string, kind: "conflict" | "error" | null, nodes: Node[] = []): void {
      const tr = tbody.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(id)}"]`);
      tbody.querySelector(`tr[data-note-for="${CSS.escape(id)}"]`)?.remove();
      if (!tr) return;
      tr.classList.remove("conflict", "error");
      if (!kind) return;
      tr.classList.add(kind);
      tr.after(h("tr", { class: "k-row-note " + kind, "data-note-for": id },
        h("td", { colspan: String(visible().length + 1) }, ...nodes)));
    },
    flash(id: string): void {
      const tr = tbody.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(id)}"]`);
      if (!tr) return;
      tr.classList.add("is-new");
      tr.scrollIntoView?.({ block: "nearest" });
      window.setTimeout(() => tr.classList.remove("is-new"), 2400);
    },
    setBusy(on: boolean): void { table.setAttribute("aria-busy", String(on)); },
  };
  renderColList();
  render();
  return api;
}
