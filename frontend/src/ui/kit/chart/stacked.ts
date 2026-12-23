/**
 * Horizontal stacked bars: one row per type or floor, one segment per status.
 * Plain HTML (flex) so ends stay round at any width; each row sits on a faint full-width track,
 * and the count sits right after the label so the eye never travels across the card.
 * When nothing in the chart is monitored yet, the bars become simple counts in the accent colour.
 */
import { h } from "../../../lib/dom";
import { STATUS_TH } from "../../../lib/status";
import { type Seg, emptyFig, legend, n, pct, pickable, srTable, withTooltip } from "./common";

/** Never put "down" next to "warn" (deutan ΔE 5.3 in the light theme) nor grey next to "ok". */
export const STATUS_ORDER = ["ok", "warn", "maintenance", "down", "nodata", "unmonitored"] as const;
export type StatusKey = (typeof STATUS_ORDER)[number];

export function statusSegs(c: Record<StatusKey, number>): Seg[] {
  return STATUS_ORDER.map((k) => ({ key: k, label: STATUS_TH[k], value: c[k] ?? 0, cls: "st-" + k }));
}

export interface BarRow { key: string; label: string; segs: Seg[] }

export function stackedBars(o: { title: string; rows: BarRow[]; onPick: (row: string, seg: string | null) => void; max?: number;
  /** biggest first (types); leave off where the order means something (floors by level) */
  sort?: boolean }): HTMLElement {
  const total = (r: BarRow) => r.segs.reduce((a, x) => a + x.value, 0);
  let rows = o.rows.filter((r) => total(r) > 0);
  if (o.sort) rows = [...rows].sort((a, b) => total(b) - total(a));
  if (!rows.length) return emptyFig(o.title);
  const max = o.max ?? 8;
  if (rows.length > max) { // a long tail folds into one row, never more colours or rows
    const head = rows.slice(0, max - 1), tail = rows.slice(max - 1);
    const segs = tail[0]?.segs.map((sg, i) => ({ ...sg, value: tail.reduce((a, r) => a + (r.segs[i]?.value ?? 0), 0) })) ?? [];
    rows = [...head, { key: "__other", label: `อื่นๆ (${tail.length})`, segs }];
  }
  const sums = (rows[0]?.segs ?? []).map((sg, i) => ({ ...sg, value: rows.reduce((a, r) => a + (r.segs[i]?.value ?? 0), 0) }));
  const live = sums.filter((x) => x.value);
  // only "not monitored" anywhere: a status split says nothing, so show plain counts
  const countOnly = live.every((x) => x.key === "unmonitored");
  const most = Math.max(...rows.map(total));

  const list = h("div", { class: "stacked" + (countOnly ? " count-only" : ""), role: "group", "aria-label": o.title });
  for (const r of rows) {
    const t = total(r);
    const lbl = h("button", { type: "button", class: "lbl", title: r.label }, r.label);
    lbl.setAttribute("aria-label", `${r.label} · ทั้งหมด ${n(t)}`);
    lbl.addEventListener("click", () => o.onPick(r.key, null));
    const bar = h("span", { class: "fill", style: `width:${Math.max(1.5, (100 * t) / most).toFixed(2)}%` });
    if (countOnly) {
      const seg = h("span", { class: "seg cat-a", style: "flex-grow:1", "data-seg": "all" });
      pickable(seg, `${r.label} ${n(t)} ชิ้น`, () => o.onPick(r.key, null));
      bar.append(seg);
    } else {
      for (const sg of r.segs) {
        if (!sg.value) continue;
        const seg = h("span", { class: "seg " + sg.cls, style: `flex-grow:${sg.value}`, "data-seg": sg.key });
        pickable(seg, `${r.label} · ${sg.label} ${n(sg.value)}`, () => o.onPick(r.key, sg.key));
        seg.dataset["tip"] = `${r.label} · ${sg.label} ${n(sg.value)} (${pct(sg.value, t)}%)`;
        bar.append(seg);
      }
    }
    list.append(h("div", { class: "bar-row", "data-row": r.key }, lbl, h("span", { class: "val" }, n(t)), h("span", { class: "track" }, bar)));
  }
  const fig = h("figure", { class: "chart chart-bars" }, h("figcaption", {}, o.title),
    countOnly ? h("p", { class: "chart-hint" }, "จำนวนชิ้น · ยังไม่ได้ตั้ง monitor จึงยังไม่แยกสถานะ") : legend(live), list,
    srTable(o.title, ["", ...sums.map((x) => x.label), "รวม"], rows.map((r) => [r.label, ...r.segs.map((x) => x.value), total(r)])));
  withTooltip(fig);
  return fig;
}
