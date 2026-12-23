/**
 * The sites map: Thailand as one themed shape with a gradient and a soft
 * glowing edge, a pin per site - accent while open (with a pulse ring), muted once closed, bigger with more devices.
 * Pins drop in one after another when the map draws (CSS, off for reduced motion). Hover or focus shows a card (name ·
 * province · devices); click or Enter opens the site. A site without coordinates sits at its province's middle; up to
 * three sites on one spot fan out around it, four or more become one numbered bubble that fans out when clicked.
 * Hovering a row of the page's site list (`[data-site]`) lights its pin, and a pin lights its row.
 * No tiles, nothing from the internet, no style attributes (CSP): the card is placed through the CSSOM.
 * Pins of sites with devices showing ขัดข้อง / เฝ้าระวัง take that colour (`data-tone`), and the card counts them (q24-fault).
 * Zoom and pan through the viewBox: the + / − / reset buttons, ctrl+wheel or a pinch at the pointer, and dragging;
 * pins keep their size on screen and crowded spots come apart as you zoom in.
 */
import type { Site } from "../api/sites";
import { PROVINCES } from "../lib/th-provinces";
import { CENTROIDS, OUTLINE, VIEW, project } from "../lib/th-geo";
import { applyStyle, h } from "../lib/dom";
import { s } from "./kit/chart/common";
import { iconButton } from "./kit";
import "../styles/thai-map.css";

export interface Pin { site: Site; x: number; y: number; r: number }
interface Group { x: number; y: number; members: Pin[] }

const CLUSTER = 4; // this many sites on one spot become a numbered bubble
let uid = 0;

/** sites that would overlap (~15 px on screen) share a group at the first one's place; `f` = how zoomed out (1 = whole map) */
function place(sites: Site[], f = 1): Group[] {
  const groups: Group[] = [];
  for (const site of sites) {
    const at = site.lat !== null && site.lon !== null ? [site.lat, site.lon] as const : CENTROIDS[site.province_code ?? ""];
    if (!at) continue;
    const [x, y] = project(at[0], at[1]);
    const r = f * Math.min(60, 24 + 5 * Math.sqrt(site.devices)); // map units: the map shows at ~1/3 size
    const near = groups.find((g) => Math.hypot(g.x - x, g.y - y) < 50 * f);
    if (near) near.members.push({ site, x: near.x, y: near.y, r }); else groups.push({ x, y, members: [{ site, x, y, r }] });
  }
  return groups;
}

function fan(g: Group, f = 1): Pin[] {
  if (g.members.length === 1) return g.members;
  const d = f * (40 + 10 * g.members.length);
  return g.members.map((p, i) => {
    const a = (2 * Math.PI * i) / g.members.length - Math.PI / 2; // on a small ring around the spot
    return { ...p, x: p.x + d * Math.cos(a), y: p.y + d * Math.sin(a) };
  });
}

/** where each site's pin goes, every group fanned out (sites with no place at all are left out) */
export function pins(sites: Site[], f = 1): Pin[] {
  return place(sites, f).flatMap((g) => fan(g, f));
}

/** ขัดข้อง wins over เฝ้าระวัง; a closed site has no tone */
/** UX.57: a site outside the user's scope has no count to show */
const held = (site: Site): string => (site.in_scope === false ? "นอกขอบเขตบัญชีของคุณ" : `อุปกรณ์ ${site.devices.toLocaleString("th-TH")} ชิ้น`);

export const tone = (site: Site): "down" | "warn" | null =>
  site.status === "closed" ? null : (site.down ?? 0) > 0 ? "down" : (site.warn ?? 0) > 0 ? "warn" : null;
const MAX_ZOOM = 8;

export function createThaiMap(o: { onOpen: (code: string) => void }): { el: HTMLElement; set(sites: Site[]): void } {
  const n = ++uid; // ids for the gradient and glow, unique per map on the page
  const grad = s("linearGradient", { id: `tm-grad-${n}`, x1: 0, y1: 0, x2: 0.4, y2: 1 });
  grad.append(s("stop", { offset: 0, class: "tm-g1" }), s("stop", { offset: 1, class: "tm-g2" }));
  const glow = s("filter", { id: `tm-glow-${n}`, x: "-20%", y: "-20%", width: "140%", height: "140%" });
  glow.append(s("feGaussianBlur", { stdDeviation: 14 }));
  const defs = s("defs");
  defs.append(grad, glow);
  const layer = s("g", { class: "tm-pins" });
  const svg = s("svg", { viewBox: `0 0 ${VIEW.w} ${VIEW.h}`, class: "tm-svg", role: "group", "aria-label": "แผนที่ไซต์งาน" });
  svg.append(defs, s("path", { d: OUTLINE, class: "tm-edge", filter: `url(#tm-glow-${n})` }),
    s("path", { d: OUTLINE, class: "tm-land", fill: `url(#tm-grad-${n})` }), layer);
  const tip = h("p", { class: "tm-tip", "aria-live": "polite" });
  const missing = h("p", { class: "tm-missing note" });
  const card = h("div", { class: "tm-card", role: "tooltip", hidden: true });
  const zoomIn = iconButton({ icon: "plus", label: "ซูมเข้า", onClick: () => zoom(1.6) });
  const zoomOut = iconButton({ icon: "minus", label: "ซูมออก", onClick: () => zoom(1 / 1.6) });
  const reset = iconButton({ icon: "maximize", label: "ดูทั้งประเทศ", onClick: () => { vb = { x: 0, y: 0, w: VIEW.w, h: VIEW.h }; view(); } });
  const tools = h("div", { class: "tm-tools", role: "group", "aria-label": "ซูมแผนที่" }, zoomIn, zoomOut, reset);
  const el = h("figure", { class: "tm" }, h("div", { class: "tm-stage" }, svg, card, tools), h("figcaption", {}, tip, missing));
  const open = new Set<string>(); // clusters the user fanned out
  let last: Site[] = [];
  let wired: Element | null = null;

  const prov = (site: Site) => PROVINCES[site.province_code ?? ""];
  const num = (v: number) => v.toLocaleString("th-TH");
  const faults = (site: Site) => [site.down ? `ขัดข้อง ${num(site.down)}` : "", site.warn ? `เฝ้าระวัง ${num(site.warn)}` : ""].filter(Boolean).join(" · ");
  function label(site: Site): string {
    return `${site.name}${prov(site) ? ` · ${prov(site)}` : ""} · ${held(site)}${faults(site) ? ` · ${faults(site)}` : ""}${site.status === "closed" ? " · จบแล้ว" : ""}`;
  }

  // ---- zoom and pan: the part of the map in view, in map units
  let vb = { x: 0, y: 0, w: VIEW.w, h: VIEW.h };
  let zoomed = 1; // the zoom the pins were drawn for
  function view(): void {
    vb.w = Math.min(VIEW.w, Math.max(VIEW.w / MAX_ZOOM, vb.w));
    vb.h = vb.w * (VIEW.h / VIEW.w);
    vb.x = Math.min(VIEW.w - vb.w, Math.max(0, vb.x));
    vb.y = Math.min(VIEW.h - vb.h, Math.max(0, vb.y));
    svg.setAttribute("viewBox", `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`);
    el.classList.toggle("is-zoomed", vb.w < VIEW.w);
    zoomOut.disabled = reset.disabled = vb.w >= VIEW.w;
    zoomIn.disabled = vb.w <= VIEW.w / MAX_ZOOM + 0.5;
    if (Math.abs(vb.w - zoomed) > 0.5) { zoomed = vb.w; draw(false); } // pins keep their size on screen, without dropping in again
  }
  /** zoom by `k` around a map point (the middle of the view by default) */
  function zoom(k: number, at = { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }): void {
    const w = vb.w / k;
    vb = { x: at.x - ((at.x - vb.x) * w) / vb.w, y: at.y - ((at.y - vb.y) * w) / vb.w, w, h: 0 };
    view();
  }
  const toMap = (e: { clientX: number; clientY: number }) => {
    const b = svg.getBoundingClientRect();
    return { x: vb.x + ((e.clientX - b.left) / (b.width || 1)) * vb.w, y: vb.y + ((e.clientY - b.top) / (b.height || 1)) * vb.h };
  };
  svg.addEventListener("wheel", (e) => { // a pinch arrives as ctrl+wheel; a plain wheel still scrolls the page
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoom(Math.exp(-e.deltaY / 200), toMap(e));
  }, { passive: false });
  let drag: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null;
  let dragged = false; // swallow the click that ends a drag
  svg.addEventListener("pointerdown", (e) => {
    if (vb.w >= VIEW.w || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, vx: vb.x, vy: vb.y, moved: false };
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const b = svg.getBoundingClientRect();
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) { drag.moved = true; svg.setPointerCapture?.(e.pointerId); card.hidden = true; }
    vb.x = drag.vx - (dx / (b.width || 1)) * vb.w;
    vb.y = drag.vy - (dy / (b.height || 1)) * vb.h;
    view();
  });
  const end = () => { dragged = !!drag?.moved; drag = null; };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener("click", (e) => { if (dragged) { e.stopPropagation(); dragged = false; } }, true);
  const page = () => el.closest(".page") ?? el.parentElement;
  const rowOf = (code: string) => page()?.querySelector(`[data-site="${CSS.escape(code)}"]`) ?? null;

  function showCard(site: Site, x: number, y: number): void {
    card.replaceChildren(h("b", {}, site.name),
      h("span", {}, [prov(site), held(site)].filter(Boolean).join(" · ")),
      ...(faults(site) ? [h("span", { class: "tm-faults", "data-tone": tone(site) ?? "" }, faults(site))] : []),
      h("small", {}, site.status === "closed" ? "จบแล้ว · คลิกเพื่อเปิดไซต์" : "คลิกเพื่อเปิดไซต์"));
    const box = svg.getBoundingClientRect();
    const stage = card.parentElement?.getBoundingClientRect() ?? box;
    applyStyle(card, `left:${(box.left - stage.left + ((x - vb.x) / vb.w) * box.width).toFixed(1)}px;` +
      `top:${(box.top - stage.top + ((y - vb.y) / vb.h) * box.height).toFixed(1)}px`);
    card.classList.toggle("is-below", y - vb.y < vb.h * 0.3); // near the top, the card opens under the pin so it stays on the map
    card.hidden = false;
    tip.textContent = label(site);
  }
  function hot(code: string, on: boolean): void {
    layer.querySelector(`[data-pin="${CSS.escape(code)}"]`)?.classList.toggle("is-hot", on);
    rowOf(code)?.classList.toggle("is-hot", on);
  }
  /** the page's list rows light their pins (wired once the map is on a page) */
  function wire(): void {
    const root = page();
    if (!root || root === wired) return;
    wired = root;
    const code = (e: Event) => {
      const row = e.target instanceof Element ? e.target.closest("[data-site]") : null;
      return row && !el.contains(row) ? row.getAttribute("data-site") : null;
    };
    root.addEventListener("pointerover", (e) => { const c = code(e); if (c) hot(c, true); });
    root.addEventListener("pointerout", (e) => { const c = code(e); if (c) hot(c, false); });
  }

  function pinEl(p: Pin, i: number): SVGGElement {
    const g = s("g", { class: "tm-pin", "data-pin": p.site.code, "data-status": p.site.status, "data-i": Math.min(i, 12),
      role: "button", tabindex: 0, "aria-label": label(p.site), ...(tone(p.site) ? { "data-tone": tone(p.site) as string } : {}) });
    const at = { cx: p.x.toFixed(1), cy: p.y.toFixed(1) };
    if (p.site.status !== "closed") g.append(s("circle", { ...at, r: p.r.toFixed(1), class: "tm-ring" }));
    g.append(s("title", {}, label(p.site)), s("circle", { ...at, r: p.r.toFixed(1), class: "tm-dot" }),
      s("circle", { ...at, r: (p.r * 0.36).toFixed(1), class: "tm-core" }));
    const enter = () => { showCard(p.site, p.x, p.y); hot(p.site.code, true); };
    const leave = () => { card.hidden = true; hot(p.site.code, false); };
    g.addEventListener("pointerenter", enter);
    g.addEventListener("focus", enter);
    g.addEventListener("pointerleave", leave);
    g.addEventListener("blur", leave);
    g.addEventListener("click", () => o.onOpen(p.site.code));
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); o.onOpen(p.site.code); } });
    return g;
  }
  function clusterEl(g: Group, key: string, i: number): SVGGElement {
    const names = g.members.map((p) => p.site.name).join(", ");
    const r = (vb.w / VIEW.w) * (40 + 4 * Math.sqrt(g.members.length));
    const worst = g.members.some((p) => tone(p.site) === "down") ? "down" : g.members.some((p) => tone(p.site) === "warn") ? "warn" : null;
    const b = s("g", { class: "tm-pin tm-cluster", "data-cluster": key, "data-i": Math.min(i, 12), role: "button", tabindex: 0,
      "aria-label": `${g.members.length} ไซต์ใกล้กัน: ${names} · คลิกเพื่อแยกดู`, ...(worst ? { "data-tone": worst } : {}) });
    const at = { cx: g.x.toFixed(1), cy: g.y.toFixed(1) };
    b.append(s("title", {}, names), s("circle", { ...at, r: r.toFixed(1), class: "tm-ring" }),
      s("circle", { ...at, r: r.toFixed(1), class: "tm-dot" }),
      s("text", { x: g.x.toFixed(1), y: g.y.toFixed(1), class: "tm-count", "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": (46 * (vb.w / VIEW.w)).toFixed(1) }, // map units, like the bubble: the same size on screen at any zoom
        String(g.members.length)));
    const expand = () => { open.add(key); draw(); };
    b.addEventListener("click", expand);
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); expand(); } });
    b.addEventListener("pointerenter", () => { tip.textContent = `${g.members.length} ไซต์: ${names}`; });
    return b;
  }

  function draw(drop = true): void {
    const f = vb.w / VIEW.w;
    layer.classList.toggle("tm-still", !drop);
    const groups = place(last, f);
    const shapes: { r: number; make: (i: number) => SVGGElement }[] = [];
    for (const g of groups) {
      const key = g.members.map((p) => p.site.code).join("|");
      if (g.members.length >= CLUSTER && !open.has(key)) shapes.push({ r: 99, make: (i) => clusterEl(g, key, i) });
      else for (const p of fan(g, f)) shapes.push({ r: p.r, make: (i) => pinEl(p, i) });
    }
    // big ones first so small pins stay on top; `data-i` staggers the drop-in (CSS)
    layer.replaceChildren(...shapes.sort((a, b) => b.r - a.r).map((x, i) => x.make(i)));
    card.hidden = true;
  }

  view(); // the buttons' first state
  return {
    el,
    set(sites) {
      last = sites;
      open.clear();
      draw();
      wire();
      const placed = new Set(place(sites).flatMap((g) => g.members.map((p) => p.site.id)));
      const left = sites.filter((x) => !placed.has(x.id));
      missing.textContent = left.length ? `ไม่มีตำแหน่งบนแผนที่ (ไม่ระบุพิกัดและจังหวัด): ${left.map((x) => x.name).join(", ")}` : "";
      tip.textContent = placed.size ? "ชี้หรือแตะหมุดเพื่อดูชื่อไซต์" : "ไม่มีไซต์ที่ตรงกับตัวกรอง";
    },
  };
}
