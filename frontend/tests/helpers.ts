import { vi } from "vitest";

export type Route = [method: string, path: string, status: number, body: unknown];
export interface Call { method: string; path: string; body: unknown; headers: Headers }

/** Stub global fetch with a tiny router. Later routes with the same key win (for "after save" states). */
export function server(routes: Route[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = url.replace("/api/v1", "");
    calls.push({ method, path, body: typeof init.body === "string" ? JSON.parse(init.body) : (init.body ?? null), headers: new Headers(init.headers) });
    const r = [...routes].reverse().find(([m, p]) => m === method && p === path);
    if (!r) return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "ไม่พบ " + path } }), { status: 404 });
    return new Response(r[2] === 204 ? null : JSON.stringify(r[3]), { status: r[2], headers: { "content-type": "application/json" } });
  }));
  vi.stubGlobal("matchMedia", () => ({ matches: false }) as unknown as MediaQueryList);
  return calls;
}

export const flush = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

/** SPEC §16.4 — what `/auth/me` sends for each role (the backend table is the source of truth). */
const ALL = ["view", "comment.write", "alert.ack", "report.export"];
const SUPPORT = [...ALL, "asset.edit", "placement.move", "stocktake.count", "ma.check", "repair.edit", "license.edit", "site.transfer", "forms.edit", "srcheck.check", "people.edit", "track.edit"];
const SYSTEM = [...SUPPORT, "floorplan.edit", "monitoring.config", "revision.revert", "data.import", "stocktake.manage", "ma.manage", "repair.import", "license.secret", "license.import", "site.manage", "srcheck.certify", "srcheck.manage", "people.config", "audit.view"];
export const PERMS: Record<string, string[]> = {
  it_operator: ALL,
  it_support: SUPPORT,
  it_system: SYSTEM,
  admin: [...SYSTEM, "asset.restore", "floor.manage", "comment.moderate", "user.manage", "db.admin", "notify.manage", "integration.manage", "site.reopen"],
};
