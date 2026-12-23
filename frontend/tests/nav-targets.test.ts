import { describe, expect, it } from "vitest";
import { type NavTarget, matchTargets } from "../src/ui/nav-targets";

const t = (id: string, label: string, words: string[] = [], hint = ""): NavTarget => ({ id, label, hint, icon: "file", words });
const ALL = [
  t("reports", "รายงาน", ["report", "excel", "ส่งออก"]),
  t("reports#all", "ฐานข้อมูลทั้งหมด (Excel)", ["export", "ทุกตาราง"], "รายงาน"),
  t("database", "ฐานข้อมูล: สำรอง / กู้คืน", ["backup", "restore", "db"]),
  t("reports#ma", "MA คอมพิวเตอร์ประจำเดือน", ["บำรุงรักษา", "maintenance", "FM-IT-01-03"], "รายงาน"),
  t("floor:3", "ชั้น 3", ["floor 3"]),
];
const ids = (q: string) => matchTargets(q, ALL).map((x) => x.id);

describe("page / module search (Q17)", () => {
  it("finds a page by its Thai name, best match first", () => {
    expect(ids("ฐานข้อมูลทั้งหมด")).toEqual(["reports#all"]);
    expect(ids("ฐานข้อมูล")[0]).toBe("database"); // the name that starts with it beats the longer one
    expect(ids("ฐานข้อมูล")).toContain("reports#all");
  });

  it("matches English, codes and other words, ignoring case and spaces", () => {
    expect(ids("ma")).toEqual(["reports#ma"]);
    expect(ids("  MA  ")).toEqual(["reports#ma"]);
    expect(ids("backup")).toEqual(["database"]);
    expect(ids("fm-it-01")).toEqual(["reports#ma"]);
    expect(ids("floor 3")).toEqual(["floor:3"]);
  });

  it("every word must match; nothing for an empty question; at most a handful", () => {
    expect(ids("excel ส่งออก")).toEqual(["reports"]);
    expect(ids("")).toEqual([]);
    expect(ids("zzz")).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) => t(`p${i}`, `หน้า ${i}`));
    expect(matchTargets("หน้า", many)).toHaveLength(5);
  });

  it("a short word like 'ma' does not match inside other words", () => {
    const withPlatform = [...ALL, t("x", "Information", ["format"])];
    expect(matchTargets("ma", withPlatform).map((x) => x.id)).toEqual(["reports#ma"]);
  });
});
