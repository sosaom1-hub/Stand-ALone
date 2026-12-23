/**
 * The phone menu: a bar at the foot of the screen (home · floors · assets · more), shown at 860 px and under instead of the side rail. "More" slides up a sheet with every menu item of the
 * rail, in the rail's groups. Items are plain links, like the rail's; a plain tap goes through `onGo`.
 * NV.4 on a phone (q23-phone): the header has no room for the bell, so the bell is the sheet's first row; the
 * sheet's rows carry the rail's numbers and "more" shows their sum, so the header's account never wraps.
 */
import { th } from "../i18n/th";
import { h } from "../lib/dom";
import { icon } from "./kit";
import { type NavItem, navItemAt } from "./nav-items";

// a device's QR label is read by the phone's own camera app, which opens /a/<code>
const BAR: { key: string; label?: string }[] = [{ key: "home" }, { key: "floors", label: th.nav.barFloors },
  { key: "assets", label: th.nav.barAssets }];

export function createBottomBar(o: { items: NavItem[]; onGo: (item: NavItem) => void; onAlerts?: () => void }): {
  el: HTMLElement; setCurrent(pathname: string, hash: string): void; setBadges(counts: Record<string, number>): void;
  setAlerts(n: number): void; dispose(): void;
} {
  const t = th.nav;
  const links: { key: string; a: HTMLAnchorElement }[] = [];
  const link = (i: NavItem, cls: string, label: string, after?: () => void) => {
    const a = h("a", { class: cls, href: i.href, "data-key": i.key }, icon(i.icon, { size: 20 }), h("span", {}, label));
    a.addEventListener("click", (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab
      e.preventDefault();
      after?.();
      o.onGo(i);
    });
    links.push({ key: i.key, a });
    return a;
  };

  const bell = h("button", { type: "button", class: "bb-row bb-bell" }, icon("bell", { size: 20 }), h("span", {}, "แจ้งเตือน"));
  bell.addEventListener("click", () => { close(false); o.onAlerts?.(); });
  const sheet = h("div", { class: "bb-sheet", id: "bb-sheet", role: "dialog", "aria-modal": "true", "aria-label": t.more, hidden: true },
    h("div", { class: "bb-sh-head" }, h("b", {}, t.more)), ...(o.onAlerts ? [bell] : []),
    ...(Object.keys(t.groups) as (keyof typeof t.groups)[]).flatMap((g) => {
      const items = o.items.filter((i) => i.group === g);
      if (!items.length) return [];
      return [h("div", { class: "bb-grp", role: "group", "aria-labelledby": `bb-g-${g}` },
        h("div", { class: "bb-gh", id: `bb-g-${g}` }, t.groups[g]),
        ...items.map((i) => link(i, "bb-row", i.label, () => close(false))))];
    }));
  const scrim = h("div", { class: "bb-scrim", hidden: true });
  const more = h("button", { type: "button", class: "bb-btn bb-more", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": "bb-sheet" },
    icon("menu", { size: 20 }), h("span", {}, t.more));
  const bar = h("nav", { class: "bb", "aria-label": t.label },
    ...BAR.flatMap((b) => {
      const i = o.items.find((x) => x.key === b.key);
      return i ? [link(i, "bb-btn", b.label ?? i.label)] : []; // no permission: the bar just has fewer buttons
    }), more);
  const el = h("div", { class: "bbar" }, scrim, sheet, bar);

  function open(): void {
    sheet.hidden = scrim.hidden = false;
    more.setAttribute("aria-expanded", "true");
    (sheet.querySelector<HTMLElement>("[aria-current]") ?? sheet.querySelector<HTMLElement>("a"))?.focus();
    document.addEventListener("keydown", onKey);
  }
  function close(focus: boolean): void {
    if (sheet.hidden) return;
    sheet.hidden = scrim.hidden = true;
    more.setAttribute("aria-expanded", "false");
    document.removeEventListener("keydown", onKey);
    if (focus) more.focus();
  }
  /** a number on `el` while something waits (0 = none); returns it for the sum on "more" */
  function count(el: HTMLElement, n: number): number {
    const b = el.querySelector<HTMLElement>(":scope > .rail-badge");
    if (!n) { b?.remove(); return 0; }
    (b ?? el.appendChild(h("span", { class: "rail-badge", "aria-hidden": "true" }))).textContent = n > 99 ? "99+" : String(n);
    return n;
  }
  let rows: Record<string, number> = {};
  let alerts = 0;
  function paint(): void {
    let sum = count(bell, alerts);
    for (const { key, a } of links) { const n = count(a, rows[key] ?? 0); if (a.classList.contains("bb-row")) sum += n; }
    count(more, sum);
    if (sum) more.setAttribute("aria-label", `${t.more} (รอ ${sum} รายการ)`); else more.removeAttribute("aria-label");
  }
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(true); } };
  more.addEventListener("click", () => (sheet.hidden ? open() : close(true)));
  scrim.addEventListener("click", () => close(true));

  return {
    el,
    setCurrent(pathname, hash) {
      const cur = navItemAt(o.items, pathname, hash)?.key;
      for (const { key, a } of links) if (key === cur) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      more.classList.toggle("on", !!cur && !BAR.some((b) => b.key === cur)); // the open page lives under "more"
    },
    setBadges(counts) { rows = counts; paint(); },
    setAlerts(n) { alerts = n; paint(); },
    dispose: () => document.removeEventListener("keydown", onKey),
  };
}
