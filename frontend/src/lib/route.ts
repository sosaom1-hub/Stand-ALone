/** Deep links: /floors/<level>?asset=<id> */
export interface Route { level: number | null; asset: string | null }

const ID = /^[0-9a-zA-Z-]{1,64}$/;

export function parseRoute(pathname: string, search: string): Route {
  const m = /^\/floors\/(-?\d{1,3})\/?$/.exec(pathname);
  const asset = new URLSearchParams(search).get("asset");
  return { level: m ? Number(m[1]) : null, asset: asset && ID.test(asset) ? asset : null };
}

export function routeFor(level: number, asset: string | null): string {
  return `/floors/${level}` + (asset ? `?asset=${encodeURIComponent(asset)}` : "");
}
