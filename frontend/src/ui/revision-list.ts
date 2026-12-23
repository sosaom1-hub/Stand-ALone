/**
 * A list of revisions: what was done, by whom, when, and each changed field before → after.
 * "ย้อนกลับ" asks once more, then calls the API; a stale row explains what is there now instead.
 * Used by the drawer's history tab and the history page; the page groups rows under a heading per day (`byDay`).
 */
import { ApiError } from "../api/client";
import { type Revision, revisionsApi } from "../api/revisions";
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { initials } from "../lib/presence";
import { ACTION_TH, ENTITY_TH, FIELD_TH, diffRows, fmtValue } from "../lib/revisions";
import { type IconName, button, icon } from "./kit";

interface StaleDiff { field: string; expected: unknown; current: unknown }

const ACTION_ICON: Record<string, IconName> = { create: "plus", update: "pencil", delete: "trash", restore: "rotate", revert: "undo" };
const TZ = "Asia/Bangkok";
const KEY = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAY = new Intl.DateTimeFormat("th-TH", { timeZone: TZ, weekday: "long", day: "numeric", month: "short", year: "numeric" });

/** "2026-11-12" — the Bangkok calendar day of an instant */
export const dayKey = (d: Date | string): string => KEY.format(typeof d === "string" ? new Date(d) : d);
function dayLabel(iso: string): { rel: string | null; full: string } {
  const k = dayKey(iso);
  const now = new Date();
  const rel = k === dayKey(now) ? "วันนี้" : k === dayKey(new Date(now.getTime() - 86_400_000)) ? "เมื่อวาน" : null;
  return { rel, full: DAY.format(new Date(iso)) };
}

export function createRevisionList(o: {
  canRevert: boolean;
  /** say which kind of thing each row is about (the page mixes them; the drawer is all one asset) */
  showEntity: boolean;
  onReverted: (revisionId: number, newRevisionId: number) => void;
  empty?: string;
  /** group under a heading per Bangkok day; rows then show only the time */
  byDay?: boolean;
}): { el: HTMLElement; set(items: Revision[]): void; append(items: Revision[]): void } {
  const el = h("ol", { class: "revs" + (o.byDay ? " by-day" : "") });
  let lastDay: string | null = null;
  const dayCount = new Map<string, { n: number; out: HTMLElement }>();

  function staleBox(err: ApiError): Node[] {
    const diff = (err.details["diff"] as StaleDiff[] | undefined) ?? [];
    const rows = diff.filter((d) => d.field !== "updated_by_id").map((d) => h("tr", {},
      h("th", { scope: "row" }, FIELD_TH[d.field] ?? d.field),
      h("td", {}, fmtValue(d.field, d.expected)), h("td", {}, fmtValue(d.field, d.current))));
    const out: Node[] = [h("p", {}, err.message)];
    if (rows.length) out.push(h("table", { class: "rev-diff stale" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, ""), h("th", { scope: "col" }, "หลังรายการนี้"), h("th", { scope: "col" }, "ตอนนี้"))),
      h("tbody", {}, ...rows)));
    return out;
  }

  function dayHead(r: Revision): HTMLElement {
    const k = dayKey(r.at);
    const { rel, full } = dayLabel(r.at);
    const out = h("span", { class: "rev-day-n" });
    dayCount.set(k, { n: 0, out });
    return h("li", { class: "rev-day", "data-day": k },
      h("span", { class: "rev-day-t" }, rel ? h("b", {}, rel) : null, h("span", {}, full)), out);
  }

  function row(r: Revision): HTMLElement {
    const err = h("div", { class: "rev-err", role: "alert", hidden: true });
    const done = h("p", { class: "note rev-done", role: "status" });
    const who = r.user_name ?? "ระบบ";
    const when = o.byDay
      ? h("time", { datetime: r.at, title: dateTime(r.at) }, TIME.format(new Date(r.at)))
      : h("time", { datetime: r.at }, dateTime(r.at));
    const badges: HTMLElement[] = [];
    if (r.reverts_id) badges.push(h("span", { class: "rev-badge" }, icon("undo", { size: 12 }), `ย้อนรายการ #${r.reverts_id}`));
    if (r.reverted_by) badges.push(h("span", { class: "rev-badge done" }, icon("check", { size: 12 }), `ย้อนแล้ว (#${r.reverted_by})`));
    const diffs = r.action === "create" || r.action === "delete" ? [] : diffRows(r);
    let acts: HTMLElement | null = null;
    if (o.canRevert && r.revertible) {
      let armed = false;
      const b = button({ label: "ย้อนกลับ", size: "sm", variant: "ghost", icon: "undo", onClick: () => {
        if (!armed) { // a revert writes to live data: one more click to be sure
          armed = true;
          b.querySelector(".k-btn-label")?.replaceChildren("ยืนยันย้อนกลับ?");
          b.setAttribute("aria-label", "ยืนยันย้อนกลับ?");
          b.dataset["armed"] = "true";
          return;
        }
        err.hidden = true;
        b.setLoading(true);
        revisionsApi.revert(r.id)
          .then((res) => { done.textContent = "ย้อนกลับแล้ว"; b.remove(); o.onReverted(r.id, res.revision_id); })
          .catch((e: unknown) => {
            err.replaceChildren(...(e instanceof ApiError ? (e.code === "REVISION_STALE" ? staleBox(e) : [h("p", {}, e.message)])
              : [h("p", {}, "ย้อนกลับไม่ได้")]));
            err.hidden = false;
            b.setLoading(false);
          });
      } });
      b.dataset["act"] = "revert";
      b.setAttribute("aria-label", "ย้อนกลับ");
      b.title = "ย้อนรายการนี้กลับ — กดอีกครั้งเพื่อยืนยัน";
      acts = h("div", { class: "rev-acts" }, b);
    }
    const sub = r.action === "create" ? "เพิ่มรายการใหม่" : r.action === "delete" ? "ลบรายการนี้" : null;
    return h("li", { class: "rev act-" + r.action, "data-rev": String(r.id) },
      h("span", { class: "rev-dot", "aria-hidden": "true" }, icon(ACTION_ICON[r.action] ?? "pencil", { size: 14 })),
      h("div", { class: "rev-body" },
        h("div", { class: "rev-head" },
          h("span", { class: "tag rev-act" }, ACTION_TH[r.action] ?? r.action),
          h("b", { class: "rev-title" }, r.label || ENTITY_TH[r.entity] || r.entity),
          o.showEntity || r.entity !== "asset" ? h("span", { class: "rev-ent" }, ENTITY_TH[r.entity] ?? r.entity) : null,
          h("span", { class: "sp" }), acts),
        h("div", { class: "rev-meta" },
          h("span", { class: "rev-who" }, h("span", { class: "avatar", "aria-hidden": "true" }, initials(who)), who),
          h("span", { class: "rev-sep", "aria-hidden": "true" }, "·"), when, ...badges),
        diffs.length ? h("table", { class: "rev-diff" },
          h("caption", { class: "sr-only" }, "ค่าก่อนและหลัง"),
          h("tbody", {}, ...diffs.map((d) => h("tr", {},
            h("th", { scope: "row" }, d.label),
            h("td", { class: "before" }, h("span", { class: "rev-v" }, d.before)),
            h("td", { class: "arrow", "aria-label": "เป็น" }, icon("arrow-right", { size: 14 })),
            h("td", { class: "after" }, h("span", { class: "rev-v" }, d.after)))))) : null,
        sub && diffs.length === 0 ? h("p", { class: "rev-sub" }, sub) : null,
        err, done));
  }

  function rows(items: Revision[]): HTMLElement[] {
    if (!o.byDay) return items.map(row);
    const out: HTMLElement[] = [];
    for (const r of items) {
      const k = dayKey(r.at);
      if (k !== lastDay) { out.push(dayHead(r)); lastDay = k; }
      out.push(row(r));
      const c = dayCount.get(k);
      if (c) { c.n++; c.out.textContent = `${c.n.toLocaleString("th-TH")} รายการ`; }
    }
    return out;
  }

  return {
    el,
    set(items) {
      lastDay = null;
      dayCount.clear();
      el.replaceChildren(...(items.length ? rows(items)
        : [h("li", { class: "note rev-empty" }, icon("history", { size: 28 }), h("span", {}, o.empty ?? "ยังไม่มีประวัติ"))]));
    },
    append(items) { el.append(...rows(items)); },
  };
}
