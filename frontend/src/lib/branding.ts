/**
 * The product and company name, from the server's .env (APP_NAME / COMPANY_NAME) so another company rebrands
 * without rebuilding. Defaults show until /branding answers; a failed load keeps them.
 */
export const BRAND = { appName: "Stand-ALone IT Ops", company: "My Company · IT" };

export async function loadBranding(): Promise<void> {
  try {
    const r = await fetch("/api/v1/branding", { credentials: "same-origin" });
    if (!r.ok) return;
    const b = (await r.json()) as { app_name?: unknown; company_name?: unknown };
    if (typeof b.app_name === "string" && b.app_name) BRAND.appName = b.app_name;
    if (typeof b.company_name === "string") BRAND.company = b.company_name;
  } catch { /* offline or an older server: keep the defaults */ }
  document.title = BRAND.appName;
}
