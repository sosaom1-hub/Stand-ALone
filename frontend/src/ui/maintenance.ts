/** Maintenance-window pieces shared by the drawer (one device) and the alerts tab (a whole floor). */
import { type MaintenanceWindow, windowsApi } from "../api/monitor";
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { button } from "./kit";

type Act = (fn: () => Promise<unknown>) => Promise<void>;

export function windowRow(w: MaintenanceWindow, canConfig: boolean, act: Act): HTMLElement {
  const row = h("div", { class: "mw", "data-window": w.id },
    h("b", {}, w.reason), h("small", {}, `${dateTime(w.starts_at)} – ${dateTime(w.ends_at)}${w.created_by_name ? " · " + w.created_by_name : ""}`));
  if (canConfig) {
    const cancel = button({ label: "ยกเลิก", size: "sm", variant: "ghost", onClick: () => void act(() => windowsApi.cancel(w.id)) });
    cancel.dataset["act"] = "cancel-window";
    row.append(cancel);
  }
  return row;
}

/** "start maintenance now for N hours" on one device or one floor */
export function windowForm(target: { asset_id: string } | { floor_id: string }, act: Act, cta = "เริ่มปิดปรับปรุง"): HTMLFormElement {
  const hoursSel = h("select", { name: "hours", class: "k-control", "aria-label": "นานเท่าไร" },
    ...[1, 2, 4, 8, 24].map((n) => h("option", { value: String(n) }, `${n} ชม.`)));
  const reason = h("input", { name: "reason", class: "k-control", required: true, minlength: "2", maxlength: "500",
    placeholder: "เหตุผล เช่น เปลี่ยน UPS", "aria-label": "เหตุผล" });
  const f = h("form", { class: "mw-form" }, hoursSel, reason, button({ label: cta, size: "sm", variant: "secondary", type: "submit" }));
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const start = new Date();
    const end = new Date(start.getTime() + Number(hoursSel.value) * 3_600_000);
    void act(() => windowsApi.create({ ...target, starts_at: start.toISOString(), ends_at: end.toISOString(), reason: reason.value.trim() }))
      .then(() => { reason.value = ""; });
  });
  return f;
}
