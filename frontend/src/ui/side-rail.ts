/**
 * The side rail: the module menu in groups, beside every page. 232 px with names, or 64 px of icons
 * with tooltips; the button at its foot or `[` switches, and the choice is kept per browser (a screen under
 * 1280 px starts narrow). The open page is marked with aria-current. Items are plain links, so a middle click
 * opens a new tab; a plain click goes through `onGo` (the shell's router).
 */
import { th } from "../i18n/th";
import { BRAND } from "../lib/branding";
import { h } from "../lib/dom";
import { icon } from "./kit";
import { type NavItem, navItemAt } from "./nav-items";

const KEY = "itops-rail";
const FOLD_KEY = "itops-rail-fold"; // nav-rail B: the admin group starts folded; opening it is remembered
const FOLDS: readonly string[] = ["system"];

function stored(): boolean | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "narrow" ? true : v === "wide" ? false : null;
  } catch { return null; } // storage off (private window): just don't remember
}

export function createSideRail(o: { items: NavItem[]; onGo: (item: NavItem) => void }):
  { el: HTMLElement; setCurrent(pathname: string, hash: string): void; setBadges(counts: Record<string, number>): void; dispose(): void } {
  const t = th.nav;
  const links = new Map<string, HTMLAnchorElement>();
  const folds = new Map<string, (open: boolean, keep: boolean) => void>();
  let opened: string[] = [];
  try { opened = (localStorage.getItem(FOLD_KEY) ?? "").split(",").filter(Boolean); } catch { /* not remembered */ }
  const groups = (Object.keys(t.groups) as (keyof typeof t.groups)[]).flatMap((g) => {
    const items = o.items.filter((i) => i.group === g);
    if (!items.length) return []; // a group with nothing this user may open is not shown
    const list = items.map((i) => {
        const a = h("a", { class: "rail-link", href: i.href, "data-key": i.key, ...(i.id ? { id: i.id } : {}) },
          icon(i.icon, { size: 20 }), h("span", { class: "rail-lbl" }, i.label));
        a.addEventListener("click", (e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // let the browser open a new tab
          e.preventDefault();
          o.onGo(i);
        });
        links.set(i.key, a);
        return a;
      });
    if (!FOLDS.includes(g)) {
      return [h("div", { class: "rail-grp", role: "group", "aria-labelledby": `rail-g-${g}` },
        h("div", { class: "rail-gh", id: `rail-g-${g}` }, t.groups[g]), ...list)];
    }
    // a foldable group: its heading is a button; a narrow rail (no headings) always shows the icons
    const body = h("div", { class: "rail-fold-body", id: `rail-f-${g}` }, ...list);
    const head = h("button", { type: "button", class: "rail-gh rail-fold", id: `rail-g-${g}`, "aria-controls": `rail-f-${g}` },
      h("span", {}, t.groups[g]), icon("chevron-down", { size: 14 }));
    const grp = h("div", { class: "rail-grp", role: "group", "aria-labelledby": `rail-g-${g}` }, head, body);
    const set = (open: boolean, keep: boolean) => {
      grp.classList.toggle("folded", !open);
      head.setAttribute("aria-expanded", String(open));
      if (!keep) return;
      opened = open ? [...new Set([...opened, g])] : opened.filter((x) => x !== g);
      try { localStorage.setItem(FOLD_KEY, opened.join(",")); } catch { /* not remembered */ }
    };
    head.addEventListener("click", () => set(grp.classList.contains("folded"), true));
    set(opened.includes(g), false);
    folds.set(g, set);
    return [grp];
  });
  const toggleLbl = h("span", { class: "rail-lbl" });
  const toggle = h("button", { type: "button", class: "rail-toggle", "aria-controls": "side-rail" }, icon("panel-left", { size: 20 }), toggleLbl);
  const el = h("nav", { class: "rail", id: "side-rail", "aria-label": t.label },
    h("div", { class: "rail-head" }, h("b", {}, BRAND.appName), h("small", {}, BRAND.company)),
    h("div", { class: "rail-body" }, ...groups),
    toggle);

  function setNarrow(narrow: boolean, keep: boolean): void {
    el.classList.toggle("narrow", narrow);
    toggle.setAttribute("aria-expanded", String(!narrow));
    const label = narrow ? t.expand : t.collapse;
    toggle.setAttribute("aria-label", label);
    toggle.title = label + " ( [ )";
    toggleLbl.textContent = label;
    // a narrow rail shows only icons: the name becomes the tooltip
    for (const [key, a] of links) {
      const name = o.items.find((i) => i.key === key)?.label ?? "";
      if (narrow) { a.title = name; a.setAttribute("aria-label", name); } else { a.removeAttribute("title"); a.removeAttribute("aria-label"); }
    }
    if (keep) try { localStorage.setItem(KEY, narrow ? "narrow" : "wide"); } catch { /* not remembered */ }
  }
  setNarrow(stored() ?? window.innerWidth < 1280, false);
  toggle.addEventListener("click", () => setNarrow(!el.classList.contains("narrow"), true));
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "[" || e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
    setNarrow(!el.classList.contains("narrow"), true);
  };
  document.addEventListener("keydown", onKey);

  return {
    el,
    setCurrent(pathname, hash) {
      const item = navItemAt(o.items, pathname, hash);
      for (const [key, a] of links) if (key === item?.key) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      if (item) folds.get(item.group)?.(true, false); // never hide the open page inside a folded group
    },
    /** NV.4: a number beside an item while something waits there (0 = none shown) */
    setBadges(counts) {
      for (const [key, a] of links) {
        const n = counts[key] ?? 0;
        let b = a.querySelector<HTMLElement>(".rail-badge");
        if (!n) { b?.remove(); a.querySelector(".rail-wait")?.remove(); continue; }
        if (!b) { b = h("span", { class: "rail-badge", "aria-hidden": "true" }); a.append(b, h("span", { class: "sr-only rail-wait" })); }
        b.textContent = n > 99 ? "99+" : String(n);
        const wait = a.querySelector(".rail-wait");
        if (wait) wait.textContent = ` (รอ ${n} รายการ)`;
      }
    },
    dispose: () => document.removeEventListener("keydown", onKey),
  };
}
