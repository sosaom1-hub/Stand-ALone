/**
 * The login backdrop: an isometric stack of floor plates — the HQ — with device lights that pulse,
 * data packets running up the network riser and out to the rooms, and status rings rippling out.
 * Pure decoration (no data from the server before sign-in), drawn on one 2D canvas.
 *
 * Colours come from the theme tokens and follow a theme switch. The pointer tilts the building a little.
 * Reduced motion: one still frame. The loop pauses while the tab is hidden and ends when the canvas
 * leaves the page.
 */

type RGB = [number, number, number];
interface Node { f: number; u: number; v: number; phase: number; tone: 0 | 1 | 2 } // tone: accent / teal / ok
interface Packet { a: P3; b: P3; t: number; speed: number; tone: number }
interface Ripple { at: P3; t: number; warn: boolean }
type P3 = [number, number, number]; // x, y across the plate (0..1), z = height
type P2 = [number, number]; // on the canvas

const FLOORS = 5, GAP = 0.32, PLATE_W = 1, PLATE_D = 0.62;
const RISER: [number, number] = [0.14, 0.18];
const MIN_GAP = 260; // px: below this the building can't fit beside the text

/** a small deterministic random, so the building looks the same on every visit */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function rgb(v: string, fallback: RGB): RGB {
  const m = /^#([0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return fallback;
  const n = parseInt(m[1] ?? "0", 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;

/** Where the building may stand, in CSS px of the stage: between the text column and the card. */
export interface StageFrame { x0: number; x1: number; /** no room beside the text: stand behind the card here */ behind: number }

export function createLoginStage(): { el: HTMLElement; setFrame(f: StageFrame | null): void; dispose(): void } {
  const canvas = document.createElement("canvas");
  const el = document.createElement("div");
  el.className = "lg-canvas";
  el.append(canvas);
  const ctx = canvas.getContext?.("2d") ?? null;
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const rand = rng(111); // a fixed seed: the same picture every visit
  const nodes: Node[] = [];
  for (let f = 0; f < FLOORS; f++) {
    for (let i = 0; i < 9; i++) {
      let u: number, v: number;
      do { u = 0.08 + rand() * 0.84; v = 0.1 + rand() * 0.8; } while (Math.hypot(u - RISER[0], v - RISER[1] / PLATE_D) < 0.14);
      nodes.push({ f, u, v: v * PLATE_D, phase: rand() * Math.PI * 2, tone: (rand() < 0.55 ? 0 : rand() < 0.5 ? 1 : 2) as 0 | 1 | 2 });
    }
  }
  const stars = Array.from({ length: 70 }, () => ({ x: rand(), y: rand(), r: 0.4 + rand() * 1.2, p: rand() * 6.28, s: 0.002 + rand() * 0.006 }));
  const packets: Packet[] = [];
  const ripples: Ripple[] = [];

  let colors = { accent: [62, 174, 227] as RGB, teal: [45, 212, 191] as RGB, ok: [52, 211, 153] as RGB, warn: [251, 191, 36] as RGB,
    fg: [231, 237, 244] as RGB, line: [34, 44, 58] as RGB, light: false };
  function readColors(): void {
    const cs = getComputedStyle(document.documentElement);
    const v = (k: string, f: RGB) => rgb(cs.getPropertyValue(k), f);
    colors = { accent: v("--accent", colors.accent), teal: v("--hue-teal", colors.teal), ok: v("--ok", colors.ok), warn: v("--warn", colors.warn),
      fg: v("--fg", colors.fg), line: v("--line-strong", colors.line), light: document.documentElement.dataset["theme"] === "light" };
  }
  readColors();
  const themeWatch = typeof MutationObserver === "function" ? new MutationObserver(() => { readColors(); if (reduce) draw(4); }) : null;
  themeWatch?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  // ---- size
  let W = 0, H = 0, dpr = 1;
  let room: StageFrame | null = null; // where the building may stand
  function resize(): void {
    const r = el.getBoundingClientRect?.();
    W = Math.max(1, Math.round(r?.width || 800));
    H = Math.max(1, Math.round(r?.height || 600));
    dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    if (reduce) draw(4);
  }
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  ro?.observe(el);

  // ---- pointer parallax (smoothed)
  let px = 0, py = 0, tx = 0, ty = 0;
  const onMove = (e: PointerEvent) => { tx = (e.clientX / innerWidth - 0.5) * 2; ty = (e.clientY / innerHeight - 0.5) * 2; };
  if (!reduce) addEventListener("pointermove", onMove, { passive: true });

  // ---- isometric projection with a gentle sway
  function project(p: P3, t: number): [number, number] {
    // fit the building into the free gap; too narrow → it becomes a faint backdrop behind everything
    const gap = room ? room.x1 - room.x0 : 0;
    const wide = gap >= MIN_GAP;
    const scale = wide ? Math.min(gap / 1.6, H * 0.42) : Math.min(W * 0.62, H * 0.5);
    const ang = -0.12 + px * 0.16 + Math.sin(t * 0.18) * 0.04;
    const x = p[0] - PLATE_W / 2, y = p[1] - PLATE_D / 2;
    const rx = x * Math.cos(ang) - y * Math.sin(ang), ry = x * Math.sin(ang) + y * Math.cos(ang);
    const cx = (room ? (wide ? (room.x0 + room.x1) / 2 : room.behind) : W * 0.5) + px * 10, cy = H * (wide ? 0.6 : 0.56) + py * 8;
    return [cx + (rx - ry) * 0.866 * scale, cy + (rx + ry) * 0.5 * scale - (p[2] - (FLOORS - 1) * GAP * 0.45) * scale * 0.62];
  }

  function spawn(t: number): void {
    if (packets.length > 46) return;
    const n = nodes[Math.floor(rand() * nodes.length)];
    if (!n) return;
    const z = n.f * GAP;
    const toNode = rand() < 0.62;
    const tone = n.tone;
    if (toNode) packets.push({ a: [RISER[0], RISER[1], z + 0.02], b: [n.u, n.v, z + 0.02], t: 0, speed: 0.55 + rand() * 0.6, tone });
    else {
      const f2 = Math.floor(rand() * FLOORS);
      packets.push({ a: [RISER[0], RISER[1], n.f * GAP + 0.02], b: [RISER[0], RISER[1], f2 * GAP + 0.02], t: 0, speed: 0.7 + rand() * 0.6, tone: 0 });
    }
    if (rand() < 0.08 + 0.02 * Math.sin(t)) ripples.push({ at: [n.u, n.v, z + 0.02], t: 0, warn: rand() < 0.18 });
  }

  // ---- one frame
  function draw(t: number): void {
    if (!ctx) return;
    const cx2 = ctx; // narrowed once for the helpers below
    const c = colors;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // stars / dust
    for (const s of stars) {
      const y = ((s.y - t * s.s) % 1 + 1) % 1;
      const a = (c.light ? 0.18 : 0.35) * (0.5 + 0.5 * Math.sin(t * 1.4 + s.p));
      ctx.fillStyle = rgba(c.light ? c.accent : c.fg, a);
      ctx.beginPath(); ctx.arc(s.x * W, y * H, s.r, 0, 6.283); ctx.fill();
    }

    // ground grid
    ctx.lineWidth = 1;
    for (let i = -4; i <= 14; i++) {
      const k = i / 10;
      const fade = 0.07 * (1 - Math.abs(k - 0.5) / 1.4);
      ctx.strokeStyle = rgba(c.accent, Math.max(0, fade));
      line(project([k * 1.6 - 0.3, -0.5, -0.12], t), project([k * 1.6 - 0.3, 1.2, -0.12], t));
      line(project([-0.4, k * 1.1 - 0.25, -0.12], t), project([1.4, k * 1.1 - 0.25, -0.12], t));
    }

    // floor plates, bottom to top, with the riser
    for (let f = 0; f < FLOORS; f++) {
      const z = f * GAP;
      const corners: P3[] = [[0, 0, z], [PLATE_W, 0, z], [PLATE_W, PLATE_D, z], [0, PLATE_D, z]];
      const [p0, p1, p2, p3] = corners.map((p) => project(p, t)) as [P2, P2, P2, P2];
      const pts = [p0, p1, p2, p3];
      const top = f === FLOORS - 1;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      const g = ctx.createLinearGradient(p0[0], p0[1], p2[0], p2[1]);
      g.addColorStop(0, rgba(c.accent, (c.light ? 0.1 : 0.12) + f * 0.012));
      g.addColorStop(1, rgba(c.teal, c.light ? 0.05 : 0.06));
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = rgba(c.accent, top ? 0.75 : 0.38); ctx.lineWidth = top ? 1.6 : 1.1; ctx.stroke();
      // the slab's front edge, for depth
      const [b0, , b2, b3] = corners.map((p) => project([p[0], p[1], p[2] - 0.035], t)) as [P2, P2, P2, P2];
      ctx.strokeStyle = rgba(c.accent, 0.18);
      line(b0, b3); line(b3, b2);
      // corner columns up to the next plate
      if (!top) for (const p of corners) { ctx.strokeStyle = rgba(c.line, c.light ? 0.25 : 0.3); line(project(p, t), project([p[0], p[1], p[2] + GAP], t)); }
    }
    ctx.strokeStyle = rgba(c.accent, 0.55); ctx.lineWidth = 2;
    line(project([RISER[0], RISER[1], 0], t), project([RISER[0], RISER[1], (FLOORS - 1) * GAP + 0.08], t));

    // device lights
    for (const n of nodes) {
      const [x, y] = project([n.u, n.v, n.f * GAP + 0.02], t);
      const col = n.tone === 0 ? c.accent : n.tone === 1 ? c.teal : c.ok;
      const k = 0.55 + 0.45 * Math.sin(t * 2 + n.phase);
      glow(x, y, 7 + k * 5, col, 0.22 * k + 0.08);
      ctx.fillStyle = rgba(col, 0.75 + 0.25 * k);
      ctx.beginPath(); ctx.arc(x, y, 1.9, 0, 6.283); ctx.fill();
    }

    // status rings
    for (const r of ripples) {
      const [x, y] = project(r.at, t);
      const col = r.warn ? c.warn : c.ok;
      ctx.strokeStyle = rgba(col, Math.max(0, 0.7 * (1 - r.t)));
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(x, y, 4 + r.t * 34, (4 + r.t * 34) * 0.5, 0, 0, 6.283); ctx.stroke();
    }

    // packets with short trails
    for (const p of packets) {
      const col = p.tone === 1 ? c.teal : p.tone === 2 ? c.ok : c.accent;
      for (let i = 0; i < 6; i++) {
        const tt = Math.max(0, p.t - i * 0.035);
        const at: P3 = [p.a[0] + (p.b[0] - p.a[0]) * tt, p.a[1] + (p.b[1] - p.a[1]) * tt, p.a[2] + (p.b[2] - p.a[2]) * tt];
        const [x, y] = project(at, t);
        ctx.fillStyle = rgba(col, (1 - i / 6) * 0.9);
        ctx.beginPath(); ctx.arc(x, y, 2.2 - i * 0.28, 0, 6.283); ctx.fill();
      }
    }

    function line(a: [number, number], b: [number, number]): void {
      cx2.beginPath(); cx2.moveTo(a[0], a[1]); cx2.lineTo(b[0], b[1]); cx2.stroke();
    }
    function glow(x: number, y: number, r: number, col: RGB, a: number): void {
      const g = cx2.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(col, a)); g.addColorStop(1, rgba(col, 0));
      cx2.fillStyle = g; cx2.beginPath(); cx2.arc(x, y, r, 0, 6.283); cx2.fill();
    }
  }

  // ---- loop
  let raf = 0, last = 0, acc = 0, stopped = false;
  // a frame costs a few ms on a normal PC, much more on software graphics or an old office PC: then draw less often
  // (the gap follows the measured cost) so the backdrop never takes the whole main thread from the form
  let lastDraw = -Infinity, cost = 0, gap = 0;
  function frame(now: number): void {
    if (stopped) return;
    if (!canvas.isConnected) { dispose(); return; }
    const t = now / 1000;
    const dt = Math.min(0.05, last ? t - last : 0.016);
    last = t;
    px += (tx - px) * 0.05; py += (ty - py) * 0.05;
    acc += dt;
    while (acc > 0.07) { spawn(t); acc -= 0.07; }
    for (const p of packets) p.t += dt * p.speed;
    for (const r of ripples) r.t += dt * 0.6;
    for (let i = packets.length - 1; i >= 0; i--) if ((packets[i]?.t ?? 1) >= 1) packets.splice(i, 1);
    for (let i = ripples.length - 1; i >= 0; i--) if ((ripples[i]?.t ?? 1) >= 1) ripples.splice(i, 1);
    if (!document.hidden && now - lastDraw >= gap) {
      const t0 = performance.now();
      draw(t);
      cost = cost * 0.8 + (performance.now() - t0) * 0.2;
      gap = cost < 6 ? 0 : Math.min(250, cost * 4);
      lastDraw = now;
    }
    raf = requestAnimationFrame(frame);
  }
  function dispose(): void {
    stopped = true;
    cancelAnimationFrame?.(raf);
    ro?.disconnect();
    themeWatch?.disconnect();
    removeEventListener("pointermove", onMove);
  }

  resize();
  if (reduce) draw(4);
  else {
    // start once the element is in the page and has a size
    raf = requestAnimationFrame((n) => { resize(); frame(n); });
  }
  return {
    el,
    setFrame(f) {
      room = f;
      el.classList.toggle("lg-backdrop", !f || f.x1 - f.x0 < MIN_GAP);
      if (reduce) draw(4);
    },
    dispose,
  };
}
