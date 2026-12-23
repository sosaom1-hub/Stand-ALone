/**
 * Go to a rack, and the automatic tour: one button per rack on the floor, and a
 * "ทัวร์" toggle that shows the overview, then each rack, every 4.5 s — for the IT room's wall screen.
 * Any touch on the scene or press of a button stops the tour (the caller calls `stop()` on scene input).
 * One row: the tour toggle first (a bar under it counts down to the next stop), then a chip per rack that
 * scrolls sideways instead of wrapping; the rack in view is marked `aria-current`.
 */
import { h } from "../lib/dom";
import { icon } from "./kit/icon";
import "../styles/rack-tour.css";

export const TOUR_MS = 4500;

export interface TourRack { id: string; name: string }
export interface RackTourDeps { goRack(id: string): void; overview(): void }

export function tourSteps(racks: TourRack[]): string[] {
  return ["overview", ...racks.map((r) => r.id)];
}

export function createRackTour(deps: RackTourDeps): {
  el: HTMLElement; setRacks(racks: TourRack[]): void; stop(): void; running(): boolean;
} {
  let racks: TourRack[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let step = 0;
  const list = h("div", { class: "rack-go" });
  const tourLabel = h("span", { class: "lbl" }, "ทัวร์");
  const tourIcon = h("span", { class: "ti" }, icon("play"));
  const tourBtn = h("button", { type: "button", class: "tg", "data-tour": "", "aria-pressed": "false", "aria-label": "ทัวร์อัตโนมัติ",
    title: "ทัวร์อัตโนมัติ: ภาพรวม แล้วทีละตู้ ทุก 4.5 วินาที" }, tourIcon, tourLabel, h("span", { class: "tick", "aria-hidden": "true" }));
  const el = h("div", { class: "g rack-tour", role: "group", "aria-label": "ไปที่ตู้" }, tourBtn, list);
  el.hidden = true;

  /** mark the rack in view (null: the overview) and bring its chip into sight */
  const mark = (id: string | null) => {
    for (const b of list.querySelectorAll<HTMLElement>("button[data-rack]")) {
      const on = b.dataset["rack"] === id;
      if (on) { b.setAttribute("aria-current", "true"); b.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }
      else b.removeAttribute("aria-current");
    }
  };
  /** restart the countdown bar under the tour button */
  const tick = () => {
    tourBtn.classList.remove("ticking");
    void tourBtn.offsetWidth; // a reflow, so the animation starts again
    if (timer !== null) tourBtn.classList.add("ticking");
  };
  const show = (s: string) => {
    mark(s === "overview" ? null : s);
    if (s === "overview") deps.overview(); else deps.goRack(s);
  };
  const next = () => {
    const steps = tourSteps(racks);
    show(steps[step % steps.length] ?? "overview");
    step++;
    tick();
  };
  function stop(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
    tourBtn.setAttribute("aria-pressed", "false");
    tourBtn.classList.remove("ticking");
    tourLabel.textContent = "ทัวร์";
    tourIcon.replaceChildren(icon("play"));
  }
  function start(): void {
    stop();
    step = 0;
    tourBtn.setAttribute("aria-pressed", "true");
    tourLabel.textContent = "หยุด";
    tourIcon.replaceChildren(icon("square"));
    timer = setInterval(next, TOUR_MS);
    next();
  }
  tourBtn.addEventListener("click", () => (timer === null ? start() : stop()));

  return {
    el,
    setRacks(next: TourRack[]) {
      racks = next;
      if (!racks.length) stop();
      el.hidden = racks.length === 0;
      list.replaceChildren(...racks.map((r) => {
        const b = h("button", { type: "button", class: "tg", "data-rack": r.id, title: `ไปที่ ${r.name}`, "aria-label": `ไปที่ ${r.name}` }, r.name);
        b.addEventListener("click", () => { stop(); mark(r.id); deps.goRack(r.id); });
        return b;
      }));
    },
    stop,
    running: () => timer !== null,
  };
}
