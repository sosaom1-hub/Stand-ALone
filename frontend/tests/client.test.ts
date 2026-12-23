import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, setCsrfToken } from "../src/api/client";

function mockFetch(status: number, body: unknown) {
  const f = vi.fn().mockResolvedValue(
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", f);
  return f;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrfToken(null);
});

describe("api client", () => {
  it("sends JSON with same-origin credentials and parses the response", async () => {
    const f = mockFetch(200, { ok: 1 });
    expect(await api.get("/auth/me")).toEqual({ ok: 1 });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/auth/me");
    expect(init.credentials).toBe("same-origin");
  });

  it("attaches the CSRF token on writes but not on reads", async () => {
    setCsrfToken("tok-123");
    const f = mockFetch(200, {});
    await api.get("/x");
    await api.post("/y", { a: 1 });
    const h = (i: number) => new Headers((f.mock.calls[i] as [string, RequestInit])[1].headers);
    expect(h(0).get("X-CSRF-Token")).toBeNull();
    expect(h(1).get("X-CSRF-Token")).toBe("tok-123");
    expect(h(1).get("Content-Type")).toBe("application/json");
    expect((f.mock.calls[1] as [string, RequestInit])[1].body).toBe('{"a":1}');
  });

  it("returns undefined for 204", async () => {
    mockFetch(204, null);
    expect(await api.post("/auth/logout")).toBeUndefined();
  });

  it("turns the server error envelope into ApiError", async () => {
    mockFetch(401, { error: { code: "AUTH_FAILED", message: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง", details: {} } });
    const err = await api.post("/auth/login", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: "AUTH_FAILED", message: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" });
  });

  it("reports a network failure in Thai", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api.get("/x")).rejects.toMatchObject({ code: "NETWORK", status: 0 });
  });
});
