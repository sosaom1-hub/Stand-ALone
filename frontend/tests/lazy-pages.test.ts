import { describe, expect, it } from "vitest";
import { start } from "../src/app";
import { FLOOR, TYPES } from "./fixtures";
import { PERMS, flush, server } from "./helpers";

const me = { user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role: "it_system",
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS["it_system"] };
const buildings = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];

function go(path: string): void {
  history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

describe("FE.1: pages load with import() on first open", () => {
  it("a page still loading when another view opens never shows up", async () => {
    history.replaceState(null, "", "/");
    server([["GET", "/auth/me", 200, me], ["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
            ["GET", "/floors/f1", 200, FLOOR]]);
    document.body.replaceChildren();
    const el = document.createElement("div");
    document.body.append(el);
    await start(el);
    await flush(5);
    go("/history");
    go("/"); // before the history page's chunk has arrived
    await flush(5);
    expect(el.querySelector(".history-page")).toBeNull();
    go("/history");
    await flush(5);
    expect(el.querySelectorAll(".history-page").length).toBe(1);
  });
});
