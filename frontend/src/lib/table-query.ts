/**
 * The asset table's filters live in the address bar so a filtered view can be shared as a link.
 * Values from the URL are checked against what the API accepts; anything else is dropped.
 */
export interface Filters {
  q: string; type: string; floor: string; room: string; status: string; is_asset: string; lifecycle: string;
  department: string; site: string; warranty_before: string; warranty_after: string; sort: string; page: number;
}
export type FilterKey = "type" | "floor" | "room" | "status" | "is_asset" | "lifecycle" | "department" | "site" | "warranty_before" | "warranty_after";

export const EMPTY: Filters = { q: "", type: "", floor: "", room: "", status: "", is_asset: "", lifecycle: "",
  department: "", site: "", warranty_before: "", warranty_after: "", sort: "name", page: 1 };

export const FILTER_KEYS: FilterKey[] = ["type", "floor", "room", "status", "is_asset", "lifecycle", "department", "site", "warranty_after", "warranty_before"];
export const SORTABLE = ["name", "asset_code", "type_code", "vendor", "model", "serial_no", "ip_address", "custodian",
  "lifecycle", "is_asset", "warranty_end", "purchase_date", "purchase_price", "invoice_no", "invoice_date", "created_at", "updated_at", "floor", "status"];
const ID = /^[0-9a-zA-Z_-]{1,64}$/;
const OK: Record<FilterKey, (v: string) => boolean> = {
  type: (v) => v.split(",").every((c) => ID.test(c)) && v.split(",").length <= 50, // "a,b": any of these types
  floor: (v) => v.split(",").every((c) => ID.test(c)) && v.split(",").length <= 50, // q-asset-multi-filter
  room: (v) => ID.test(v),
  department: (v) => ID.test(v),
  site: (v) => ID.test(v),
  status: (v) => v.split(",").every((c) => ["ok", "warn", "down", "nodata", "maintenance", "unmonitored"].includes(c)),
  is_asset: (v) => v === "true" || v === "false",
  lifecycle: (v) => ["in_use", "spare", "in_repair", "retired", "disposed"].includes(v),
  warranty_before: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  warranty_after: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
};

export function fromSearch(search: string): Filters {
  const p = new URLSearchParams(search);
  const f: Filters = { ...EMPTY };
  f.q = (p.get("q") ?? "").slice(0, 100);
  for (const k of FILTER_KEYS) {
    const v = p.get(k) ?? "";
    if (v && OK[k](v)) f[k] = v;
  }
  const sort = p.get("sort") ?? "";
  if (SORTABLE.includes(sort.replace(/^-/, ""))) f.sort = sort;
  const page = Number(p.get("page"));
  if (Number.isInteger(page) && page >= 1 && page <= 100000) f.page = page;
  return f;
}

function params(f: Filters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q.trim());
  for (const k of FILTER_KEYS) if (f[k]) p.set(k, f[k]);
  return p;
}

/** "?type=switch&is_asset=true" — defaults (name order, page 1) are left out. */
export function toSearch(f: Filters): string {
  const p = params(f);
  if (f.sort !== EMPTY.sort) p.set("sort", f.sort);
  if (f.page > 1) p.set("page", String(f.page));
  const s = p.toString().replaceAll("%2C", ","); // ?type=pc,switch reads better in a shared link
  return s ? "?" + s : "";
}

export function apiQuery(f: Filters, pageSize: number): string {
  const p = params(f);
  p.set("sort", f.sort);
  p.set("page", String(f.page));
  p.set("page_size", String(pageSize));
  return p.toString();
}

/** The filters that show as removable chips. */
export function activeFilters(f: Filters): { key: FilterKey; value: string }[] {
  return FILTER_KEYS.filter((k) => f[k]).map((k) => ({ key: k, value: f[k] }));
}
