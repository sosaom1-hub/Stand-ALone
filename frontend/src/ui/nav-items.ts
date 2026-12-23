/**
 * The side rail's menu as data: one row per item, in display order. A new module adds one row here
 * (and its page in shell.ts) — the rail lays itself out. `href` is the item's address; the shell routes to it the
 * way the browser's Back does, so a page reads its tab from the hash (/reports#ma). `id` keeps the old header
 * button's id for scripts and tests.
 */
import { th } from "../i18n/th";
import type { Perm } from "../lib/perm";
import type { IconName } from "./kit/icon";

export type NavGroupKey = keyof typeof th.nav.groups;
export interface NavItem {
  key: string;
  group: NavGroupKey;
  label: string;
  icon: IconName;
  href: string;
  /** every one of these is needed to see the item */
  perms: Perm[];
  id?: string;
}

const t = th.nav;
export const NAV_ITEMS: NavItem[] = [
  // import opens from ทะเบียนทรัพย์สิน
  { key: "home", group: "overview", label: t.home, icon: "dashboard", href: "/dashboard", perms: ["view"], id: "dashboard-btn" },
  { key: "floors", group: "overview", label: t.floors, icon: "building", href: "/floors", perms: ["view"] },
  { key: "assets", group: "assets", label: t.assets, icon: "box", href: "/assets", perms: ["view"] },
  { key: "sites", group: "assets", label: t.sites, icon: "map", href: "/sites", perms: ["view"] },
  { key: "reports", group: "routine", label: t.reports, icon: "chart-column", href: "/reports", perms: ["report.export"], id: "reports-btn" },
  { key: "history", group: "system", label: t.history, icon: "history", href: "/history", perms: ["view"], id: "history-btn" },
  { key: "audit", group: "system", label: t.audit, icon: "shield", href: "/audit", perms: ["audit.view"] },
  { key: "users", group: "system", label: t.users, icon: "user-cog", href: "/users", perms: ["user.manage"], id: "users-btn" },
  { key: "database", group: "system", label: t.database, icon: "database", href: "/database", perms: ["db.admin"], id: "db-btn" },
];

/** The item for an address: the exact one with its hash, else the one for its path ("/" and /floors/<n> = floors). */
export function navItemAt(items: NavItem[], pathname: string, hash: string): NavItem | null {
  const path = pathname === "/" || pathname.startsWith("/floors") ? "/floors" : pathname === "/import" ? "/assets"
    : pathname.replace(/^(\/sites)\/.*/, "$1"); // a page reached from another marks that one
  return items.find((i) => i.href === path + hash) ?? items.find((i) => i.href === path) ?? null;
}
