/**
 * One animation clock for the 3D scene. Pure: no Three.js, no DOM, so it is unit-tested.
 * The scene calls `step(now)` once per frame and only renders while something is still moving.
 */

/** The CSS motion tokens (styles/tokens.css), in ms. */
export const DUR = { instant: 90, quick: 160, move: 240, scene: 450 } as const;

export type Ease = (t: number) => number;

/** CSS `cubic-bezier(x1,y1,x2,y2)`: solve x(s) = t for s (Newton, then bisection), return y(s). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const bez = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  const dx = (s: number) => 3 * x1 * (1 - s) ** 2 + 6 * (x2 - x1) * s * (1 - s) + 3 * (1 - x2) * s * s;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let s = t;
    for (let i = 0; i < 8; i++) {
      const err = bez(x1, x2, s) - t;
      if (Math.abs(err) < 1e-6) return bez(y1, y2, s);
      const d = dx(s);
      if (Math.abs(d) < 1e-6) break;
      s -= err / d;
    }
    let lo = 0, hi = 1;
    s = t;
    for (let i = 0; i < 30; i++) {
      if (bez(x1, x2, s) < t) lo = s; else hi = s;
      s = (lo + hi) / 2;
    }
    return bez(y1, y2, s);
  };
}

export const easeOut = cubicBezier(0.22, 1, 0.36, 1); // --ease-out: things arriving
export const easeInOut = cubicBezier(0.65, 0, 0.35, 1); // --ease-in-out: things moving or swapping

interface Tween {
  from: number[]; to: number[]; ms: number; ease: Ease; apply: (v: number[]) => void;
  done: (() => void) | undefined; start: number | null;
}

export class Tweens {
  private readonly items = new Map<string, Tween>();

  constructor(private readonly reduce = false) {}

  /** Animate `from` → `to`, replacing any running tween with the same key. Reduced motion lands at once. */
  to(key: string, from: number[], to: number[], ms: number, apply: (v: number[]) => void, ease: Ease = easeOut,
     done?: () => void): void {
    this.items.delete(key);
    if (this.reduce || ms <= 0) {
      apply(to.slice());
      done?.();
      return;
    }
    this.items.set(key, { from: from.slice(), to: to.slice(), ms, ease, apply, done, start: null });
  }

  cancel(key: string): void { this.items.delete(key); }
  /** drop everything (the objects being animated are about to be thrown away) */
  cancelAll(): void { this.items.clear(); }
  has(key: string): boolean { return this.items.has(key); }
  get active(): boolean { return this.items.size > 0; }

  /** Advance every tween to `now` (ms). Returns whether anything is still moving. */
  step(now: number): boolean {
    for (const [key, t] of this.items) {
      if (t.start === null) t.start = now;
      const p = Math.min(1, (now - t.start) / t.ms);
      const k = t.ease(p);
      t.apply(t.from.map((f, i) => f + ((t.to[i] ?? f) - f) * k));
      if (p >= 1) {
        this.items.delete(key);
        t.done?.();
      }
    }
    return this.items.size > 0;
  }
}

/** The end angle reached by turning the short way from `from` towards `to` (radians). */
export function shortestAngle(from: number, to: number): number {
  let d = (to - from) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return from + d;
}

interface Orbit { th: number; ph: number; r: number; t: { x: number; y: number; z: number } }

/** True once the eased camera has caught up with its goal (nothing left to draw for it). */
export function settled(v: Orbit, g: Orbit, eps = 1e-3): boolean {
  return Math.abs(v.th - g.th) < eps && Math.abs(v.ph - g.ph) < eps && Math.abs(v.r - g.r) < eps * Math.max(1, g.r)
    && Math.abs(v.t.x - g.t.x) < eps && Math.abs(v.t.y - g.t.y) < eps && Math.abs(v.t.z - g.t.z) < eps;
}
