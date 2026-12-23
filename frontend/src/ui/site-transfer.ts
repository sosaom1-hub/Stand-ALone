/**
 * Moving devices to another site: the dialog that writes a transfer slip TR-2569-0001 for the
 * rows picked in a site's table, and the site page's list of slips (PDF · cancel while nothing has moved on).
 * The API checks `site.transfer` again.
 */
import { errText } from "../api/client";
import { shownOf, thaiDate } from "../lib/format";
import { type Site, type SiteTransfer, transfersApi } from "../api/sites";
import { today } from "../lib/format";
import { h } from "../lib/dom";
import { button, icon } from "./kit";
import { close, dialog, formGroup } from "./kit/dialog";
import "../styles/site-transfer.css";

const field = (text: string, control: HTMLElement, wide = false) =>
  h("label", { class: wide ? "k-field lic-wide" : "k-field" }, h("span", {}, text), control);

/** the sites devices may go to from `from`: open ones, not itself */
export const destinations = (sites: Site[], from: string): Site[] => sites.filter((s) => s.status === "active" && s.id !== from);

export function transferDialog(o: { from: Site; sites: Site[]; assetIds: string[]; onDone: (t: SiteTransfer) => void }): HTMLDialogElement {
  const to = h("select", { name: "to_site_id", class: "k-control", required: true }, h("option", { value: "" }, "— เลือกไซต์ —"),
    ...destinations(o.sites, o.from.id).map((s) => h("option", { value: s.id }, `${s.name} (${s.code})`))) as HTMLSelectElement;
  const on = h("input", { name: "transfer_on", type: "date", class: "k-control", required: true, value: today() }) as HTMLInputElement;
  const reason = h("textarea", { name: "reason", class: "k-control", maxlength: "500" }) as HTMLTextAreaElement;
  const sender = h("input", { name: "sender", class: "k-control", maxlength: "200" }) as HTMLInputElement;
  const receiver = h("input", { name: "receiver", class: "k-control", maxlength: "200" }) as HTMLInputElement;
  const msg = h("p", { class: "k-error", role: "alert" });
  const save = button({ label: `โอน ${o.assetIds.length} รายการ`, icon: "arrow-right", variant: "primary", type: "submit" });
  const form = h("form", { class: "lic-form sw-form", id: "site-transfer-form" },
    h("p", { class: "lic-wide" }, `จาก ${o.from.name} · อุปกรณ์ที่อยู่ในตู้ที่เลือกจะย้ายตามตู้ · ที่ไซต์ใหม่อุปกรณ์จะอยู่ในสถานะ "ยังไม่ได้วาง"`),
    formGroup("ปลายทาง", field("ไซต์ปลายทาง *", to), field("วันที่โอน *", on), field("เหตุผล", reason, true)),
    formGroup("ผู้ลงนามในใบโอน", field("ผู้ส่ง", sender), field("ผู้รับ", receiver)), msg);
  save.setAttribute("form", form.id);
  const dlg = dialog("โอนย้ายไปไซต์อื่น", [form], [save]);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    save.setLoading(true);
    try {
      const t = await transfersApi.create({ from_site_id: o.from.id, to_site_id: to.value, asset_ids: o.assetIds, transfer_on: on.value,
        reason: reason.value.trim(), sender: sender.value.trim(), receiver: receiver.value.trim() });
      const done = button({ label: "ปิด", variant: "primary", onClick: () => close(dlg) });
      form.replaceWith(h("div", { class: "tr-done", role: "status" }, icon("circle-check", { size: 20 }),
        h("p", {}, `ออกใบโอน `, h("b", {}, t.no), ` แล้ว · ${t.items.length} รายการ`),
        h("a", { class: "k-btn", "data-variant": "secondary", "data-size": "sm", href: transfersApi.slipUrl(t.id), target: "_blank", rel: "noopener",
          "data-act": "slip" }, icon("printer", { size: 14 }), "พิมพ์ใบโอน (PDF)")));
      save.replaceWith(done);
      o.onDone(t);
    } catch (er) { msg.textContent = errText(er, "โอนย้ายไม่ได้"); }
    save.setLoading(false);
  });
  return dlg;
}

/** the slips into and out of a site, newest first */
export function transferList(o: { site: Site; sites: Site[]; canTransfer: boolean; onChange: () => void }): HTMLElement {
  const name = (id: string) => o.sites.find((s) => s.id === id)?.name ?? "—";
  const rows = h("div", { class: "tr-rows" }, h("p", { class: "note" }, "กำลังโหลด…"));
  const el = h("section", { class: "sw-card tr-list", "aria-labelledby": "st-title" },
    h("h3", { id: "st-title" }, icon("arrow-right", { size: 16 }), "ใบโอนย้ายไซต์"), rows);
  function row(t: SiteTransfer): HTMLElement {
    const msg = h("span", { class: "k-error", role: "alert" });
    const acts: HTMLElement[] = [h("a", { class: "k-btn", "data-variant": "ghost", "data-size": "sm", href: transfersApi.slipUrl(t.id),
      target: "_blank", rel: "noopener", "data-act": "slip" }, icon("printer", { size: 14 }), "PDF")];
    if (o.canTransfer && !t.cancelled_at) {
      const undo = button({ label: "ยกเลิก", size: "sm", variant: "ghost", onClick: async () => {
        const why = window.prompt(`เหตุผลที่ยกเลิกใบโอน ${t.no} (อุปกรณ์จะกลับไซต์เดิมแบบยังไม่ได้วาง)`)?.trim();
        if (!why) return;
        try { await transfersApi.cancel(t.id, why); o.onChange(); } catch (er) { msg.textContent = errText(er, "ยกเลิกไม่ได้"); }
      } });
      undo.dataset["act"] = "cancel-transfer";
      acts.push(undo);
    }
    const out = t.from_site_id === o.site.id;
    return h("div", { class: "tr-row", "data-transfer": t.no },
      h("b", {}, t.no), h("span", {}, thaiDate(t.transfer_on)),
      h("span", {}, out ? `ออกไป ${name(t.to_site_id)}` : `เข้าจาก ${name(t.from_site_id)}`),
      h("span", { class: "tr-why" }, t.reason),
      t.cancelled_at ? h("span", { class: "k-badge", "data-tone": "danger" }, "ยกเลิกแล้ว") : h("span"),
      h("span", { class: "tr-acts" }, ...acts, msg));
  }
  transfersApi.list(o.site.id)
    .then(({ items: list, total }) => {
      const cut = shownOf(list.length, total);
      rows.replaceChildren(...(list.length ? list.map(row) : [h("p", { class: "note" }, "ยังไม่มีใบโอน")]),
        ...(cut ? [h("p", { class: "note", "data-cut": "" }, cut)] : []));
    })
    .catch((e: unknown) => rows.replaceChildren(h("p", { class: "k-error", role: "alert" }, errText(e, "โหลดใบโอนไม่ได้"))));
  return el;
}
