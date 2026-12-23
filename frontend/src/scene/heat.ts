/**
 * Heat mode: devices take a colour from their temperature — blue → green → yellow →
 * red — or grey when nothing is measured. A device's own reading wins; else its room's (env-sensors). Racked gear
 * takes its rack's room. Pure: the scene only applies the colours. Status lights keep their own colours.
 */
import type { FloorDetail } from "../api/types";

/** °C → colour; below the first stop is its colour, above the last is the last */
export const HEAT_STOPS = [[18, "#38bdf8"], [22, "#34d399"], [27, "#fbbf24"], [30, "#f87171"]] as const;
export const NO_DATA = "#9aa5b1";

const rgb = (hex: string): [number, number, number] =>
  [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const hex = (c: number[]): string => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

export function heatColor(t: number | null | undefined): string {
  if (t === null || t === undefined || !Number.isFinite(t)) return NO_DATA;
  const first = HEAT_STOPS[0], last = HEAT_STOPS[3];
  if (t <= first[0]) return first[1];
  if (t >= last[0]) return last[1];
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const hi = HEAT_STOPS[i], lo = HEAT_STOPS[i - 1];
    if (!hi || !lo) break;
    const [t1, c1] = hi;
    const [t0, c0] = lo;
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      const a = rgb(c0), b = rgb(c1);
      return hex(a.map((v, j) => v + ((b[j] ?? v) - v) * k));
    }
  }
  return last[1];
}

/** a colour for every device on the floor: its own temperature, else its room's, else grey */
export function heatOf(detail: FloorDetail, roomTemps: Map<string, number | null>, deviceTemps: Map<string, number | null>):
  Map<string, string> {
  const byId = new Map(detail.assets.map((a) => [a.asset.id, a.placement]));
  const roomOf = (id: string, depth = 0): string | null => {
    const p = byId.get(id);
    if (!p) return null;
    if (p.room_id) return p.room_id;
    return p.container_id && depth < 4 ? roomOf(p.container_id, depth + 1) : null;
  };
  const out = new Map<string, string>();
  for (const { asset } of detail.assets) {
    const own = deviceTemps.get(asset.id);
    const room = roomOf(asset.id);
    out.set(asset.id, heatColor(own ?? (room ? roomTemps.get(room) : null)));
  }
  return out;
}
