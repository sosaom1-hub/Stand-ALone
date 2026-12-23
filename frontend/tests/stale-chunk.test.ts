import { beforeEach, describe, expect, it, vi } from "vitest";
import { chunkLoaded, reloadForNewRelease } from "../src/lib/stale-chunk";

describe("FE.1: a page chunk gone after a release", () => {
  beforeEach(() => sessionStorage.clear());

  it("reloads once, then gives up so it can never loop", () => {
    const reload = vi.fn();
    expect(reloadForNewRelease(reload)).toBe(true);
    expect(reloadForNewRelease(reload)).toBe(false); // the reloaded page still can't load it: the toast
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("a chunk that loads clears the flag for the next release", () => {
    const reload = vi.fn();
    reloadForNewRelease(reload);
    chunkLoaded();
    expect(reloadForNewRelease(reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
