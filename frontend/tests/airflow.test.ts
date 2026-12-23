import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { AIR_COUNT, airSetup, createAirflow, initAir, rackOrbit, stepAir } from "../src/scene/airflow";

/** two wall A/Cs high on the front wall blowing back (−z) towards a rack in the middle of the room */
const SOURCES = [{ x: -1, y: 2.0, z: 1.2, nx: 0, nz: -1 }, { x: 1, y: 2.0, z: 1.2, nx: 0, nz: -1 }];
const TARGET = { x: 0, y: 1.0, z: -0.2 };
const seeded = () => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };

describe("cold air from the A/C (SPEC §18.3 story 7)", () => {
  it("is ~70 particles drawn as one object", () => {
    const a = createAirflow(SOURCES, TARGET);
    expect(AIR_COUNT).toBe(70);
    expect(a.points).toBeInstanceOf(THREE.Points);
    expect(a.points.geometry.getAttribute("position").count).toBe(AIR_COUNT);
  });

  it("starts at the A/C units and drifts down towards the racks", () => {
    const rand = seeded();
    const s = initAir(SOURCES, TARGET, rand);
    const ys = Array.from({ length: AIR_COUNT }, (_, i) => s.pos[i * 3 + 1]!);
    expect(Math.max(...ys)).toBeGreaterThan(1.85); // fresh air at the outlet…
    expect(Math.max(...ys)).toBeLessThanOrEqual(2.0); // …never above it (already flowing: staggered ages)
    // follow the particles that are not recycled in the next 0.6 s
    const young = [...Array(AIR_COUNT).keys()].filter((i) => s.life[i]! < 1.5 && s.pos[i * 3 + 1]! > 1.2);
    expect(young.length).toBeGreaterThan(10);
    const before = young.map((i) => [s.pos[i * 3 + 1]!, s.pos[i * 3 + 2]!] as const);
    for (let k = 0; k < 20; k++) stepAir(s, 0.03, rand);
    young.forEach((i, n) => {
      expect(s.pos[i * 3 + 1]).toBeLessThan(before[n]![0]); // cold air sinks
      expect(s.pos[i * 3 + 2]).toBeLessThan(before[n]![1]); // and moves out from the wall towards the rack
    });
  });

  it("recycles particles so the stream never runs out or leaves the room", () => {
    const rand = seeded();
    const s = initAir(SOURCES, TARGET, rand);
    for (let k = 0; k < 600; k++) stepAir(s, 0.05, rand); // 30 s
    for (const v of s.pos) expect(Number.isFinite(v)).toBe(true);
    for (let i = 0; i < AIR_COUNT; i++) {
      expect(s.pos[i * 3 + 1]).toBeGreaterThanOrEqual(0);
      expect(s.pos[i * 3 + 1]).toBeLessThanOrEqual(2.3);
    }
  });

  it("has nothing to draw without an A/C", () => {
    expect(createAirflow([], TARGET).points.geometry.getAttribute("position").count).toBe(0);
  });
});

describe("where the air goes, and the view of a rack", () => {
  const fcu = (x: number) => ({ x, y: 2.1, z: 1.2, size: [0.9, 0.3, 0.2] as [number, number, number], rotationY: -Math.PI });
  const rack = { x: 0.27, y: 1.0, z: -0.18, size: [0.6, 2.0, 0.9] as [number, number, number], rotationY: 0 };

  it("blows from the bottom front of each A/C towards the racks near them", () => {
    const s = airSetup([fcu(-0.5), fcu(1.1)], [rack])!;
    expect(s.sources).toHaveLength(2);
    expect(s.sources[0]!.y).toBeCloseTo(1.95);
    expect(s.sources[0]!.nz).toBeCloseTo(-1); // turned 180°: facing into the room
    expect(s.sources[0]!.z).toBeCloseTo(1.1);
    expect(s.target.x).toBeCloseTo(0.27);
    expect(s.target.z).toBeCloseTo(-0.18);
  });

  it("is nothing without an A/C; straight out and down without racks", () => {
    expect(airSetup([], [rack])).toBeNull();
    const s = airSetup([fcu(0)], [])!;
    expect(s.target.z).toBeLessThan(1.2);
  });

  it("looks at a rack from its front", () => {
    const o = rackOrbit(rack);
    expect(o.th).toBe(0); // camera on the +z side = the rack's front
    expect(o.t).toEqual({ x: 0.27, y: 1.1, z: -0.18 });
    expect(rackOrbit({ ...rack, rotationY: Math.PI / 2 }).th).toBeCloseTo(Math.PI / 2);
  });
});
