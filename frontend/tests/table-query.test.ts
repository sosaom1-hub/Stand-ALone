import { describe, expect, it } from "vitest";
import { EMPTY, activeFilters, apiQuery, fromSearch, toSearch } from "../src/lib/table-query";

describe("table filters ↔ URL", () => {
  it("round-trips every filter through the address bar", () => {
    const f = { ...EMPTY, q: "core sw", type: "switch", is_asset: "true", lifecycle: "spare", status: "down",
      floor: "f1", room: "r1", department: "d1", site: "s1", warranty_before: "2026-12-31", sort: "-name", page: 3 };
    const s = toSearch(f);
    expect(s).toContain("type=switch");
    expect(s).toContain("is_asset=true");
    expect(fromSearch(s)).toEqual(f);
  });

  it("leaves defaults out so a plain link stays short", () => {
    expect(toSearch(EMPTY)).toBe("");
    expect(toSearch({ ...EMPTY, page: 1, sort: "name" })).toBe("");
  });

  it("drops junk from a hand-edited link", () => {
    const f = fromSearch("?is_asset=maybe&lifecycle=lost&status=x&page=-4&sort=password&warranty_before=31/12/2026&type=a%22b&foo=1");
    expect(f).toEqual(EMPTY);
  });

  it("builds the API query with page size", () => {
    const q = apiQuery({ ...EMPTY, q: " a ", type: "pc", page: 2 }, 50);
    expect(q).toBe("q=a&type=pc&sort=name&page=2&page_size=50");
  });

  it("lists active filters for the chip bar (search and paging are not chips)", () => {
    const chips = activeFilters({ ...EMPTY, q: "x", type: "pc", is_asset: "false", page: 4 });
    expect(chips.map((c) => c.key)).toEqual(["type", "is_asset"]);
  });

  it("several types round-trip through the address bar as ?type=a,b (q-asset-type-filter)", () => {
    const f = fromSearch("?type=pc,switch,ap");
    expect(f.type).toBe("pc,switch,ap");
    expect(toSearch(f)).toBe("?type=pc,switch,ap");
    expect(fromSearch(toSearch(f))).toEqual(f);
    expect(apiQuery(f, 50)).toContain("type=pc%2Cswitch%2Cap");
    expect(fromSearch("?type=pc,a%22b").type).toBe(""); // one bad code drops the filter
    expect(fromSearch("?type=,").type).toBe("");
  });
});
