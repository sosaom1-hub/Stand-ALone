/**
 * "ประวัติการเปลี่ยนแปลง": every change across the system, newest first, filtered by kind,
 * person and Bangkok dates; each row shows before → after and, for revision.revert, "ย้อนกลับ".
 */
import type { User } from "../api/auth";
import { ApiError } from "../api/client";
import { type Entity, type RevisionQuery, revisionsApi } from "../api/revisions";
import { h } from "../lib/dom";
import { can } from "../lib/perm";
import { ENTITY_TH } from "../lib/revisions";
import { button, icon, iconButton, segmented } from "../ui/kit";
import { createRevisionList, dayKey } from "../ui/revision-list";

type Range = "all" | "today" | "7d" | "30d" | "custom";
const RANGE_DAYS: Partial<Record<Range, number>> = { today: 0, "7d": 6, "30d": 29 };

const PAGE = 50;

export function createHistoryPage(o: { user: User; onClose: () => void }): { el: HTMLElement; refresh(): Promise<void> } {
  let shown = 0;
  let page = 1;
  let seq = 0;
  const entity = h("select", { name: "entity", class: "k-control", "aria-label": "ชนิด" },
    h("option", { value: "" }, "ทุกชนิด"), ...Object.entries(ENTITY_TH).map(([k, v]) => h("option", { value: k }, v)));
  const person = h("select", { name: "user", class: "k-control", "aria-label": "ผู้แก้" }, h("option", { value: "" }, "ทุกคน"));
  const from = h("input", { type: "date", name: "from", class: "k-control", "aria-label": "ตั้งแต่วันที่" });
  const to = h("input", { type: "date", name: "to", class: "k-control", "aria-label": "ถึงวันที่" });
  const count = h("span", { class: "hist-count", "data-count": "", role: "status" });
  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const list = createRevisionList({ canRevert: can(o.user, "revision.revert"), showEntity: true, empty: "ไม่พบรายการตามตัวกรองนี้",
    byDay: true, onReverted: () => void load(false) });
  const more = button({ label: "โหลดเพิ่ม", size: "sm", variant: "secondary", onClick: () => void load(true) });
  more.dataset["more"] = "";
  more.hidden = true;

  const query = (p: number): RevisionQuery => ({ entity: entity.value as Entity | "", user: person.value, from: from.value,
    to: to.value, ...(p > 1 ? { page: p } : {}), page_size: PAGE });

  async function load(append: boolean): Promise<void> {
    const my = ++seq;
    const p = append ? page + 1 : 1;
    msg.hidden = true;
    more.setLoading(append);
    try {
      const res = await revisionsApi.list(query(p));
      if (my !== seq) return;
      page = p;
      if (append) { list.append(res.items); shown += res.items.length; } else { list.set(res.items); shown = res.items.length; }
      count.textContent = `${res.total.toLocaleString("th-TH")} รายการ`;
      more.hidden = shown >= res.total;
    } catch (e) {
      if (my !== seq) return;
      msg.textContent = e instanceof ApiError ? e.message : "โหลดประวัติไม่ได้";
      msg.hidden = false;
    } finally {
      more.setLoading(false);
    }
  }
  const range = segmented<Range>({ label: "ช่วงเวลา", value: "all", onChange: (v) => {
    if (v === "custom") { from.focus(); return; }
    const days = RANGE_DAYS[v];
    const today = new Date();
    from.value = days === undefined ? "" : dayKey(new Date(today.getTime() - days * 86_400_000));
    to.value = days === undefined ? "" : dayKey(today);
    changed();
  }, options: [
    { value: "all", label: "ทั้งหมด" }, { value: "today", label: "วันนี้" }, { value: "7d", label: "7 วัน" },
    { value: "30d", label: "30 วัน" }, { value: "custom", label: "กำหนดเอง", icon: "calendar" }] });
  range.el.classList.add("hist-range");
  const reset = button({ label: "ล้างตัวกรอง", icon: "x", size: "sm", variant: "ghost", id: "hist-reset", onClick: () => {
    entity.value = ""; person.value = ""; from.value = ""; to.value = ""; range.set("all"); changed();
  } });
  function changed(): void {
    reset.hidden = !(entity.value || person.value || from.value || to.value);
    void load(false);
  }
  for (const c of [entity, person]) c.addEventListener("change", changed);
  for (const c of [from, to]) c.addEventListener("change", () => { range.set(from.value || to.value ? "custom" : "all"); changed(); });
  reset.hidden = true;

  async function loadPeople(): Promise<void> {
    try {
      const ppl = await revisionsApi.people();
      person.append(...ppl.map((x) => h("option", { value: x.id }, x.display_name)));
    } catch { /* the filter just offers "ทุกคน" */ }
  }

  const close = iconButton({ icon: "x", label: "ปิดหน้าประวัติ", onClick: () => o.onClose() });
  const el = h("section", { class: "page history-page", "aria-labelledby": "history-title" },
    h("header", { class: "page-head" }, h("span", { class: "page-icon" }, icon("history", { size: 20 })),
      h("div", { class: "rp-title" }, h("h2", { id: "history-title", tabindex: "-1" }, "ประวัติการเปลี่ยนแปลง"),
        h("span", {}, "ทุกการแก้ไขอุปกรณ์ ตำแหน่ง ห้อง วัตถุบนผัง ชั้น และการตรวจ · ย้อนกลับได้ทีละรายการ ประวัติไม่ถูกลบ")),
      h("span", { class: "sp" }), close),
    h("div", { class: "hist-filters", role: "group", "aria-label": "ตัวกรอง" },
      h("label", { class: "hist-f" }, h("span", {}, icon("layers", { size: 13 }), "ชนิด"), entity),
      h("label", { class: "hist-f" }, h("span", {}, icon("user", { size: 13 }), "ผู้แก้"), person),
      h("div", { class: "hist-f" }, h("span", {}, icon("calendar", { size: 13 }), "ช่วงเวลา"), range.el),
      h("div", { class: "hist-f" }, h("span", {}, "ตั้งแต่ – ถึง"),
        h("span", { class: "hist-dates" }, from, h("span", { "aria-hidden": "true" }, "–"), to)),
      h("div", { class: "hist-f end" }, reset, count)),
    msg, list.el, h("div", { class: "hist-more" }, more));

  return { el, refresh: async () => { await Promise.all([loadPeople(), load(false)]); } };
}
