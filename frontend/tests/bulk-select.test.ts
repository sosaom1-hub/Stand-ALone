import { describe, expect, it } from "vitest";
import { type BulkRow, picked, registerItems, registerReady, ruleItems, ruleReady, rowKey, safeKeys, toggleAll } from "../src/lib/bulk-select";

const row = (name: string, risky = false): BulkRow => ({ name, publisher: "P", risky, risk: risky ? "รีโมต" : "", suggested_name: name.split(" ")[0] ?? name });
const rows = [row("Alpha 1"), row("AnyDesk 8", true), row("Beta 2")];

describe("bulk select", () => {
  it("select all skips risky rows", () => {
    expect([...safeKeys(rows)]).toEqual(["Alpha 1|P", "Beta 2|P"]);
    expect(toggleAll(rows, new Set()).has(rowKey(rows[1]!))).toBe(false);
  });
  it("select all again clears the safe rows but keeps a risky row ticked by hand", () => {
    const first = toggleAll(rows, new Set([rowKey(rows[1]!)]));
    expect(first.size).toBe(3);
    expect([...toggleAll(rows, first)]).toEqual([rowKey(rows[1]!)]);
  });
  it("drops selected rows that left the list", () => {
    expect(picked(rows, new Set(["Alpha 1|P", "Gone|P"])).map((r) => r.name)).toEqual(["Alpha 1"]);
  });
  it("a risky row blocks saving until confirmed, and needs category and note", () => {
    const sel = picked(rows, new Set(["Alpha 1|P", "AnyDesk 8|P"]));
    const names = new Map<string, string>();
    expect(registerReady(sel, names, new Set(), "other", "ok")).toBe(false);
    expect(registerReady(sel, names, new Set(["AnyDesk 8|P"]), "other", "ok")).toBe(true);
    expect(registerReady(sel, names, new Set(["AnyDesk 8|P"]), "other", "  ")).toBe(false);
    expect(registerReady(sel, new Map([["Alpha 1|P", " "]]), new Set(["AnyDesk 8|P"]), "other", "ok")).toBe(false);
    expect(registerReady([], names, new Set(), "other", "ok")).toBe(false);
  });
  it("builds items with the edited name and the confirm flag on risky rows only", () => {
    const sel = picked(rows, new Set(["Alpha 1|P", "AnyDesk 8|P"]));
    expect(registerItems(sel, new Map([["Alpha 1|P", "Alpha Pro"]]), new Set(["AnyDesk 8|P"]))).toEqual([
      { name: "Alpha 1", publisher: "P", register_name: "Alpha Pro" },
      { name: "AnyDesk 8", publisher: "P", register_name: "AnyDesk", confirm_risky: true }]);
  });
  it("allow and ignore need each risky row confirmed; block does not", () => {
    const sel = picked(rows, new Set(["Alpha 1|P", "AnyDesk 8|P"]));
    for (const a of ["allow", "ignore"]) {
      expect(ruleReady(sel, new Set(), "ok", a)).toBe(false);
      expect(ruleReady(sel, new Set(["AnyDesk 8|P"]), "ok", a)).toBe(true);
      expect(ruleItems(sel, new Set(["AnyDesk 8|P"]), a)).toEqual([{ name: "Alpha 1", publisher: "P" }, { name: "AnyDesk 8", publisher: "P", confirm_risky: true }]);
    }
    expect(ruleReady(sel, new Set(), "ok", "block")).toBe(true);
    expect(ruleReady(sel, new Set(), " ", "block")).toBe(false);
    expect(ruleItems(sel, new Set(), "block")).toEqual([{ name: "Alpha 1", publisher: "P" }, { name: "AnyDesk 8", publisher: "P" }]);
  });
});
