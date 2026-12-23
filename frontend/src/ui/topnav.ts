/**
 * The account menu in the header. It holds
 * the rarely used actions (ความปลอดภัย, จัดหน้าต่างใหม่, ออกจากระบบ); the buttons are the shell's own — same ids, same
 * handlers — relabelled as menu rows.
 */
import { initials } from "../lib/presence";
import { h } from "../lib/dom";
import { icon } from "./kit";

/** Account button (avatar · name · role) with a menu. `items` are existing buttons, relabelled as menu rows. */
export function userMenu(o: { name: string; role: string; items: [HTMLButtonElement, string, string?][] }): HTMLElement {
  const btn = h("button", { type: "button", class: "um-btn", id: "user-menu-btn", "aria-haspopup": "menu", "aria-expanded": "false",
    "aria-controls": "user-menu", title: `บัญชีของฉัน: ${o.name} · ${o.role}`, "aria-label": `บัญชีของฉัน: ${o.name} · ${o.role}` },
    h("span", { class: "avatar um-av", "aria-hidden": "true" }, initials(o.name)),
    h("span", { class: "who" }, o.name, h("small", {}, " · " + o.role)),
    icon("chevron-down", { size: 14, className: "um-chev" }));
  const rows = o.items.map(([b, label, tone]) => {
    b.classList.add("um-item");
    b.setAttribute("role", "menuitem");
    b.removeAttribute("title");
    if (tone) b.dataset["tone"] = tone;
    b.append(h("span", { class: "um-lbl" }, label));
    return b;
  });
  const menu = h("div", { class: "um-menu", id: "user-menu", role: "menu", "aria-label": "บัญชีของฉัน", hidden: true },
    h("div", { class: "um-head" },
      h("span", { class: "avatar um-av lg", "aria-hidden": "true" }, initials(o.name)),
      h("div", {}, h("b", {}, o.name), h("small", {}, o.role))),
    ...rows.flatMap((r) => (r.dataset["tone"] === "down" ? [h("hr", { class: "um-sep" }), r] : [r])));
  const wrap = h("div", { class: "um" }, btn, menu);

  const visible = () => rows.filter((r) => getComputedStyle(r).display !== "none");
  function open(on: boolean, focusBtn = false): void {
    menu.hidden = !on;
    btn.setAttribute("aria-expanded", String(on));
    if (on) {
      (visible()[0] ?? rows[0])?.focus();
      document.addEventListener("pointerdown", outside, true);
    } else {
      document.removeEventListener("pointerdown", outside, true);
      if (focusBtn) btn.focus();
    }
  }
  const outside = (e: PointerEvent) => { if (!wrap.contains(e.target as Node)) open(false); };
  btn.addEventListener("click", () => open(menu.hidden !== false));
  btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" && menu.hidden) { e.preventDefault(); open(true); } });
  menu.addEventListener("click", (e) => { if ((e.target as Element).closest(".um-item")) open(false); });
  menu.addEventListener("keydown", (e) => {
    const list = visible();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape" || e.key === "Tab") { e.stopPropagation(); if (e.key === "Escape") e.preventDefault(); open(false, e.key === "Escape"); return; }
    let next: number | null = null;
    if (e.key === "ArrowDown") next = (i + 1) % list.length;
    else if (e.key === "ArrowUp") next = (i - 1 + list.length) % list.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = list.length - 1;
    if (next !== null) { e.preventDefault(); list[next]?.focus(); }
  });
  return wrap;
}
