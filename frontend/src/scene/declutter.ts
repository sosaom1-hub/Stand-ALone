/**
 * Labels in the 3D view that do not pile up (user request 2026-11-23). Device pins always show (they are what
 * people click, and they spread apart on their own — pin-layer.ts); a name label that would cover a pin, or a
 * more important label, steps aside: rack labels before room names before text labels. A pure function so it can
 * be tested without WebGL; floor-scene fades the losers out and back in.
 */

/** a thing on screen, in pixels: [left, top, right, bottom] */
export interface Box {
  rect: [number, number, number, number];
  /** higher wins; pins use `fixed` instead */
  priority: number;
  /** always shown and always blocks (device pins) */
  fixed?: boolean;
}

/** how much each label is worth when space is short */
export const PRIORITY = { rack: 3, room: 2, text: 1 } as const;

/** Which boxes to show. Greedy: fixed first, then by priority (ties keep the input order, so nothing flickers). */
export function declutter(boxes: readonly Box[], gap = 1): boolean[] {
  const order = boxes.map((_, i) => i).sort((a, b) => {
    const A = boxes[a], B = boxes[b];
    if (!A || !B) return 0;
    return Number(Boolean(B.fixed)) - Number(Boolean(A.fixed)) || B.priority - A.priority || a - b;
  });
  const shown: boolean[] = boxes.map(() => false);
  const taken: Box["rect"][] = [];
  for (const i of order) {
    const b = boxes[i];
    if (!b) continue;
    const [x0, y0, x1, y1] = b.rect;
    const hit = !b.fixed && taken.some(([a0, b0, a1, b1]) => x0 < a1 + gap && x1 + gap > a0 && y0 < b1 + gap && y1 + gap > b0);
    if (hit) continue;
    shown[i] = true;
    taken.push(b.rect);
  }
  return shown;
}
