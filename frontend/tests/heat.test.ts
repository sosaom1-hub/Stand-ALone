import { describe, expect, it } from "vitest";
import { HEAT_STOPS, NO_DATA, heatColor, heatOf } from "../src/scene/heat";
import { FLOOR } from "./fixtures";

describe("heat colours (SPEC §18.3 story 6)", () => {
  it("runs blue → green → yellow → red, and grey when there is no reading", () => {
    expect(HEAT_STOPS.map(([t]) => t)).toEqual([18, 22, 27, 30]);
    expect(heatColor(15)).toBe(HEAT_STOPS[0][1]); // colder than the scale: its first colour
    expect(heatColor(22)).toBe(HEAT_STOPS[1][1]);
    expect(heatColor(35)).toBe(HEAT_STOPS[3][1]);
    expect(heatColor(null)).toBe(NO_DATA);
    expect(heatColor(undefined)).toBe(NO_DATA);
    expect(heatColor(Number.NaN)).toBe(NO_DATA);
    const mid = heatColor(24.5); // between green and yellow
    expect(mid).not.toBe(HEAT_STOPS[1][1]);
    expect(mid).not.toBe(HEAT_STOPS[2][1]);
    expect(mid).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("uses the device's own temperature, else its room's — racked gear takes the rack's room", () => {
    const rooms = new Map([["r1", 24]]);
    const c = heatOf(FLOOR, rooms, new Map([["pc1", 31]]));
    expect(c.get("rack")).toBe(heatColor(24)); // the rack stands in r1
    expect(c.get("sw1")).toBe(heatColor(24)); // in the rack
    expect(c.get("pc1")).toBe(heatColor(31)); // its own reading wins
    expect(heatOf(FLOOR, new Map(), new Map()).get("rack")).toBe(NO_DATA); // no sensor: all grey
  });
});
