/**
 * "ใครออนไลน์" in the header: up to three initials then +N; the button opens a short list
 * with each person's state and where they are. A floor in the list is a link to that floor.
 *
 * A popover under the header rather than a floating panel: the panels live over the floor stage, and the
 * full pages (dashboard, reports…) cover the stage, so a panel would be hidden exactly where this is used.
 */
import type { Online } from "../api/presence";
import { th } from "../i18n/th";
import { h } from "../lib/dom";
import { initials, placeOf } from "../lib/presence";
import { icon } from "./kit";

const SHOW = 3;
const TIME = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function avatar(p: Online): HTMLElement {
  return h("span", { class: `avatar ${p.state}`, title: p.display_name, "aria-hidden": "true" }, initials(p.display_name));
}

export function createPresenceMenu(o: { meId: string; onOpenFloor: (floorId: string) => void }): {
  el: HTMLElement; set(list: Online[]): void; dispose(): void;
} {
  const btn = h("button", { type: "button", class: "pr-btn", "aria-expanded": "false", "aria-controls": "presence-list" });
  const list = h("div", { class: "pr-list", id: "presence-list", role: "dialog", "aria-label": "ผู้ใช้ที่ออนไลน์", hidden: true });
  const el = h("div", { class: "presence", hidden: true }, btn, list);
  let people: Online[] = [];

  const open = () => { list.hidden = false; btn.setAttribute("aria-expanded", "true"); renderList(); };
  const close = (focus: boolean) => {
    if (list.hidden) return;
    list.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (focus) btn.focus();
  };
  btn.addEventListener("click", () => (list.hidden ? open() : close(false)));
  // on the wrapper: Esc works whether focus is on the button or inside the list
  el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !list.hidden) { e.stopPropagation(); close(true); } });
  const outside = (e: Event) => { if (!el.contains(e.target as Node)) close(false); };
  document.addEventListener("pointerdown", outside);

  function renderList(): void {
    const active = people.filter((p) => p.state === "active").length;
    list.replaceChildren(
      h("h3", {}, `ออนไลน์ ${people.length} คน`, h("small", {}, ` · Active ${active}`)),
      h("ul", {}, ...people.map((p) => {
        const where = p.view === "floor" && p.floor_id
          ? h("button", { type: "button", class: "pr-place link", "data-floor": p.floor_id }, placeOf(p))
          : h("span", { class: "pr-place" }, placeOf(p));
        if (where instanceof HTMLButtonElement) {
          const id = p.floor_id ?? "";
          where.addEventListener("click", () => { close(false); o.onOpenFloor(id); });
        }
        return h("li", { "data-user": p.user_id, class: p.state },
          avatar(p),
          h("span", { class: "pr-who" },
            h("b", {}, p.display_name + (p.user_id === o.meId ? " (คุณ)" : "")),
            h("small", {}, (th.roles as Record<string, string>)[p.role] ?? p.role)),
          h("span", { class: "pr-where" },
            h("span", { class: "tag " + (p.state === "active" ? "live" : "") }, p.state === "active" ? "Active" : "ว่าง"),
            where,
            h("small", { title: "เห็นล่าสุด" }, p.last_seen_at ? TIME.format(new Date(p.last_seen_at)) : "")));
      })));
  }

  function set(next: Online[]): void {
    people = next;
    el.hidden = next.length === 0;
    if (!next.length) close(false);
    const active = next.filter((p) => p.state === "active").length;
    btn.setAttribute("aria-label", `ผู้ใช้ที่ออนไลน์ ${next.length} คน (Active ${active})`);
    btn.title = btn.getAttribute("aria-label") ?? ""; // beside the account's own initials: say what these are
    // UX.7: your own initials are already the account button beside this one; show the others, or an icon when you are alone
    const others = next.filter((p) => p.user_id !== o.meId);
    const more = others.length - SHOW;
    btn.replaceChildren(others.length
      ? h("span", { class: "avatars" }, ...others.slice(0, SHOW).map((p) => avatar(p)))
      : icon("users", { size: 18 }),
      ...(more > 0 ? [h("span", { class: "pr-more", "aria-hidden": "true" }, `+${more}`)] : []));
    if (!list.hidden) renderList();
  }

  return { el, set, dispose: () => document.removeEventListener("pointerdown", outside) };
}
