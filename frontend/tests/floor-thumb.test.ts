import { describe, expect, it } from "vitest";
import { floorThumb } from "../src/ui/kit/chart/floor-thumb";
import { FLOOR } from "./fixtures";

describe("floor thumbnail", () => {
  it("draws the floor outline, its rooms and a dot per placed device, as decoration", () => {
    const svg = floorThumb(FLOOR);
    expect(svg.getAttribute("aria-hidden")).toBe("true"); // the card's text says it all
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${FLOOR.floor.width_m} ${FLOOR.floor.depth_m}`);
    expect(svg.querySelectorAll("polygon.room").length).toBe(FLOOR.rooms.length);
    const onFloor = FLOOR.assets.filter((a) => a.placement.mode === "floor" && a.placement.x_m !== null).length;
    expect(svg.querySelectorAll("circle.dev").length).toBe(onFloor);
  });
});
