import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import { openDepartments } from "../src/ui/departments-dialog";
import { flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); document.body.replaceChildren(); });

const ACC = { id: "d1", code: "ACC", name: "บัญชี", kind: "department", parent_id: null, sort: 0, version: 1 };

describe("departments dialog", () => {
  it("lists the units, adds one and reloads; names stay text", async () => {
    const calls = server([["GET", "/departments", 200, [{ ...ACC, name: "<b>x</b>" }]],
      ["POST", "/departments", 201, { ...ACC, id: "d2", code: "IT", name: "ไอที" }]]);
    const onChange = vi.fn();
    const dlg = openDepartments({ onChange });
    await flush(4);
    expect(dlg.querySelector("[data-department=ACC] input")?.getAttribute("value")).toBe("<b>x</b>");
    expect(dlg.querySelector("b b")).toBeNull();
    (dlg.querySelector("[name=code]") as HTMLInputElement).value = "IT";
    (dlg.querySelector("[name=name]") as HTMLInputElement).value = "ไอที";
    dlg.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(6);
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({ code: "IT", name: "ไอที" });
    expect(onChange).toHaveBeenCalled();
  });

  it("refuses a code with a space before asking the server, and shows the server's reason on delete", async () => {
    const calls = server([["GET", "/departments", 200, [ACC]],
      ["DELETE", "/departments/d1", 409, { error: { code: "UNIT_NOT_EMPTY", message: "ลบไม่ได้ ยังมีอุปกรณ์ 2" } }]]);
    vi.stubGlobal("confirm", () => true);
    const dlg = openDepartments();
    await flush(4);
    (dlg.querySelector("[name=code]") as HTMLInputElement).value = "A B";
    (dlg.querySelector("[name=name]") as HTMLInputElement).value = "x";
    dlg.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(2);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    dlg.querySelector<HTMLButtonElement>("[data-act=delete-department]")!.click();
    await flush(4);
    expect(dlg.querySelector(".err")?.textContent).toBe("ลบไม่ได้ ยังมีอุปกรณ์ 2");
  });
});
