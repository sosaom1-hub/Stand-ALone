import { afterEach, expect, it, vi } from "vitest";
import { today } from "../src/lib/format";

afterEach(() => { vi.useRealTimers(); });

it("today() is the Bangkok calendar day, whatever the machine's zone (q-today-tz)", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T17:30:00Z")); // 00:30 on 2 Dec in Bangkok
  expect(today()).toBe("2026-12-02");
});
