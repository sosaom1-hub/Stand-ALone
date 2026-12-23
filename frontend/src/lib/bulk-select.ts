/** choosing several unknown programs; "select all" never picks a risky one, and a risky one needs its own confirm. */
export interface BulkRow { name: string; publisher: string; risky: boolean; risk: string; suggested_name: string }
export interface BulkItem { name: string; publisher: string; register_name?: string; confirm_risky?: boolean }

export const rowKey = (r: Pick<BulkRow, "name" | "publisher">): string => `${r.name}|${r.publisher}`;

/** every row that is not risky (what "เลือกทั้งหมด" ticks) */
export const safeKeys = (rows: readonly BulkRow[]): Set<string> => new Set(rows.filter((r) => !r.risky).map(rowKey));

/** all safe rows ticked -> clear; otherwise tick all safe rows, keeping a risky row the user ticked by hand */
export function toggleAll(rows: readonly BulkRow[], sel: ReadonlySet<string>): Set<string> {
  const safe = safeKeys(rows);
  const all = [...safe].every((k) => sel.has(k)) && safe.size > 0;
  const next = new Set([...sel].filter((k) => !safe.has(k)));
  if (!all) for (const k of safe) next.add(k);
  return next;
}

/** the selected rows, in list order (rows that left the list are dropped) */
export const picked = (rows: readonly BulkRow[], sel: ReadonlySet<string>): BulkRow[] => rows.filter((r) => sel.has(rowKey(r)));

/** the register dialog may save once every row has a name and each risky row is confirmed one by one */
export function registerReady(rows: readonly BulkRow[], names: ReadonlyMap<string, string>, confirmed: ReadonlySet<string>, category: string, note: string): boolean {
  return rows.length > 0 && !!category && !!note.trim()
    && rows.every((r) => (names.get(rowKey(r)) ?? r.suggested_name).trim() !== "" && (!r.risky || confirmed.has(rowKey(r))));
}

export const registerItems = (rows: readonly BulkRow[], names: ReadonlyMap<string, string>, confirmed: ReadonlySet<string>): BulkItem[] =>
  rows.map((r) => ({ name: r.name, publisher: r.publisher, register_name: (names.get(rowKey(r)) ?? r.suggested_name).trim(),
    ...(r.risky ? { confirm_risky: confirmed.has(rowKey(r)) } : {}) }));

/** allow / ignore / block (§56): a note, and for allow and ignore each risky row confirmed one by one; block is the safe outcome */
export const ruleReady = (rows: readonly BulkRow[], confirmed: ReadonlySet<string>, note: string, action: string): boolean =>
  rows.length > 0 && !!note.trim() && (action === "block" || rows.every((r) => !r.risky || confirmed.has(rowKey(r))));

export const ruleItems = (rows: readonly BulkRow[], confirmed: ReadonlySet<string>, action: string): BulkItem[] =>
  rows.map((r) => ({ name: r.name, publisher: r.publisher, ...(r.risky && action !== "block" ? { confirm_risky: confirmed.has(rowKey(r)) } : {}) }));
