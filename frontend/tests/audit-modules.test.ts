import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MODULE_TH } from "../src/pages/audit";

// q-audit-labels: every table the backend writes to audit_log is a module in /audit's filter, so each needs a Thai name.
// The table is audit()'s third argument (backend/app/audit.py); a variable there must be listed here by hand.
const APP = join(process.cwd(), "../backend/app"); // vitest runs in frontend/
const BY_VARIABLE: Record<string, string[]> = { "services/telecom.py": ["sim_cards", "internet_circuits"] }; // WHAT[model]
const REVISIONS = ["assets", "asset_placements", "rooms", "fixtures", "floors", "monitor_checks", "network_links"]; // TABLE_OF

function pyFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pyFiles(join(dir, e.name)) : e.name.endsWith(".py") ? [join(dir, e.name)] : []);
}

function auditedTables(): { tables: Set<string>; unknown: string[] } {
  const tables = new Set(REVISIONS), unknown: string[] = [];
  for (const file of pyFiles(APP)) {
    const rel = file.slice(APP.length + 1);
    for (const m of readFileSync(file, "utf8").matchAll(/\baudit\(\s*[^,()]+,\s*(?:f?"[^"]*"|[\w.[\]]+),\s*([^,)]+)/g)) {
      const arg = (m[1] ?? "").trim();
      const lit = /^"([a-z_]+)"$/.exec(arg);
      if (lit?.[1]) tables.add(lit[1]);
      else if (BY_VARIABLE[rel]) BY_VARIABLE[rel].forEach((t) => tables.add(t));
      else unknown.push(`${rel}: audit(…, ${arg})`);
    }
  }
  return { tables, unknown };
}

describe("audit modules", () => {
  it("finds the audit() calls (the scan still matches the code)", () => {
    const { tables } = auditedTables();
    expect(tables.size).toBeGreaterThan(15);
    expect(tables).toContain("sites");
  });

  it("knows every table passed by a variable", () => {
    expect(auditedTables().unknown).toEqual([]);
  });

  it("has a Thai name for every audited table", () => {
    const missing = [...auditedTables().tables].filter((t) => !MODULE_TH[t]).sort();
    expect(missing).toEqual([]);
  });
});
