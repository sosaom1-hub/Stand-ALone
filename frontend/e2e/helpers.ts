import { type Page, expect } from "@playwright/test";

export const E2E_USER = "e2e";
export const E2E_PASSWORD = "E2E-Only-Test-Pass-1"; // test database only (backend/tests/e2e_reset.py)

/** Fresh browser state with a chosen theme and the 3D view. */
export async function prepare(page: Page, theme: "dark" | "light" = "dark"): Promise<void> {
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("itops-theme", t);
      localStorage.removeItem("itops.view");
      // the home page building (SPEC §24): still and at noon, so pictures and frame counts do not depend on the clock
    } catch { /* ignore */ }
  }, theme);
}

/** The 6-digit code an authenticator app shows for `secretB32` (RFC 6238: SHA-1, 30 s), `shift` steps from now. */
export async function totp(secretB32: string, shift = 0): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secretB32.replace(/[\s=]/g, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = new Uint8Array((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(Date.now() / 1000 / 30) + shift));
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new DataView(await crypto.subtle.sign("HMAC", k, counter.buffer));
  const off = mac.getUint8(mac.byteLength - 1) & 0x0f;
  return String((mac.getUint32(off) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * Signs in on `path`; the default opens floor 1 (home "/" is the dashboard since P6.8). With `mfaSecret`, the second
 * step (SPEC §19.4) is answered with the code the authenticator app would show.
 */
export async function login(page: Page, path = "/floors/1",
  who: { user?: string; password?: string; mfaSecret?: string } = {}): Promise<void> {
  await page.goto(path);
  await page.locator("input[name=username]").fill(who.user ?? E2E_USER);
  await page.locator("input[name=password]").fill(who.password ?? E2E_PASSWORD);
  await page.locator("button[type=submit]").click();
  if (who.mfaSecret) {
    const code = page.locator("form#mfa input[name=code]");
    await expect(code).toBeVisible();
    await code.fill(await totp(who.mfaSecret, 1)); // the next step: never the one a previous sign-in just used
  }
  // the first view after signing in builds the 3D scene; on the software graphics e2e uses (and on a busy machine
  // shared by several test runs) that takes a few seconds, more than the 5 s default
  await expect(page.locator(".asset-list [data-id]").first()).toBeVisible({ timeout: 15_000 });
}

/** Let the 3D camera finish its fly-in before looking. */
export async function settle(page: Page, ms = 2500): Promise<void> {
  await page.waitForTimeout(ms);
}

type Fx = { kind: string; x_m: number; y_m: number; w_m: number; d_m: number; rotation_deg: number };
/**
 * A spot on floor 1 at least 1.2 m from every wall-like fixture and every device, whose screen point (camera as
 * it is now) is the 3D canvas itself — not under a panel. Returns plan metres and the client pixel.
 */
export async function clearSpot(page: Page, floorId: string): Promise<{ x: number; y: number; sx: number; sy: number }> {
  const plan = await (await page.request.get(`/api/v1/floors/${floorId}`)).json() as {
    floor: { width_m: number; depth_m: number }; fixtures: Fx[]; assets: { placement: { x_m: number | null; y_m: number | null } }[] };
  const walls = plan.fixtures.filter((f) => ["wall", "glass_wall", "partition", "column"].includes(f.kind));
  const near = (x: number, y: number, f: Fx) => { // inside the wall's rectangle grown by 1.2 m
    const t = (-f.rotation_deg * Math.PI) / 180, dx = x - f.x_m, dy = y - f.y_m;
    const lx = dx * Math.cos(t) - dy * Math.sin(t), ly = dx * Math.sin(t) + dy * Math.cos(t);
    return Math.abs(lx) < f.w_m / 2 + 1.2 && Math.abs(ly) < f.d_m / 2 + 1.2;
  };
  const dots = plan.assets.map((a) => a.placement).filter((p) => p.x_m !== null && p.y_m !== null);
  const candidates: [number, number][] = [];
  for (let y = 2; y < plan.floor.depth_m - 1; y += 0.5) {
    for (let x = 2; x < plan.floor.width_m - 1; x += 0.5) {
      if (walls.some((w) => near(x, y, w)) || dots.some((p) => Math.hypot((p.x_m ?? 0) - x, (p.y_m ?? 0) - y) < 1.2)) continue;
      candidates.push([x, y]);
    }
  }
  const hit = await page.evaluate((list) => {
    type S = { screenOf(x: number, y: number, z?: number): { x: number; y: number } | null };
    const scene = (window as unknown as { __itopsScene: S }).__itopsScene;
    const canvas = document.querySelector(".scene canvas");
    for (const [x, y] of list) {
      const p = scene.screenOf(x, y);
      // the point and a little above it (where a model stands) must both be open canvas
      if (p && document.elementFromPoint(p.x, p.y) === canvas && document.elementFromPoint(p.x, p.y - 40) === canvas) {
        return { x, y, sx: p.x, sy: p.y };
      }
    }
    return null;
  }, candidates);
  if (!hit) throw new Error("no clear spot on floor 1");
  return hit;
}
