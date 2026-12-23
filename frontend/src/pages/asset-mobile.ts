/**
 * The page a QR label opens on a phone (Task 17): `/a/<asset code>` (or `/a/<id>`).
 * One device, said plainly: what it is, its code, where it is — and one big button that opens it on the plan.
 * No 3D here (a phone in a server room needs the answer, not a scene). Names are text, never markup.
 */
import { ApiError } from "../api/client";
import { floorsApi } from "../api/floors";
import { type SearchHit, searchApi } from "../api/search";
import { BRAND } from "../lib/branding";
import { h } from "../lib/dom";
import { typeIcon } from "../lib/icons";
import { icon } from "../ui/kit";
import "../styles/asset-mobile.css";

function where(x: SearchHit): string {
  if (x.placed) return [x.floor_name ?? (x.floor_level ? `ชั้น ${x.floor_level}` : ""), x.room_name].filter(Boolean).join(" · ");
  return x.start_floor ? `ยังไม่ได้วางบนผัง (รอวางชั้น ${x.start_floor})` : "ยังไม่ได้วางบนผัง";
}

export function createAssetMobile(key: string): HTMLElement {
  const body = h("div", { class: "am-body", "aria-live": "polite" }, h("p", { class: "am-note" }, "กำลังค้นหาอุปกรณ์…"));
  const el = h("main", { class: "asset-mobile" },
    h("header", { class: "am-top" }, h("span", { class: "am-brand" }, icon("qr-code", { size: 18 }), BRAND.appName)),
    body);

  void (async () => {
    try {
      const [x, types] = await Promise.all([searchApi.lookup(key), floorsApi.types().catch(() => [])]);
      const t = types.find((y) => y.code === x.type_code);
      const row = (label: string, value: string | null, mono = false) =>
        value ? [h("dt", {}, label), h("dd", { class: mono ? "mono" : "" }, value)] : [];
      const open = x.placed && x.floor_level
        ? h("a", { class: "k-btn am-open", id: "am-open", "data-variant": "primary", href: `/floors/${x.floor_level}?asset=${encodeURIComponent(x.id)}` },
          icon("map"), "เปิดบนผัง")
        : null;
      body.replaceChildren(
        h("section", { class: "am-card", style: `--c:${t?.color ?? "#94a3b8"}` },
          h("span", { class: "am-ic", "aria-hidden": "true" }, icon(typeIcon(x.type_code), { size: 28 })),
          h("p", { class: "am-type" }, t?.name_th ?? x.type_code),
          h("h1", {}, x.name),
          h("p", { class: "am-where", "data-placed": String(x.placed) }, icon(x.placed ? "map" : "package", { size: 16 }), where(x)),
          h("dl", { class: "am-facts" },
            ...row("รหัสทรัพย์สิน", x.asset_code, true), ...row("IP", x.ip_address, true),
            ...row("Serial No.", x.serial_no, true), ...row("Hostname", x.hostname, true))),
        ...(open ? [open] : []),
        h("a", { class: "k-btn am-home", "data-variant": "secondary", href: "/" }, "หน้าหลัก"));
    } catch (e) {
      body.replaceChildren(
        h("p", { class: "am-err", role: "alert" }, e instanceof ApiError ? e.message : "โหลดข้อมูลไม่ได้ ลองอีกครั้ง"),
        h("a", { class: "k-btn am-home", "data-variant": "secondary", href: "/" }, "หน้าหลัก"));
    }
  })();
  return el;
}
