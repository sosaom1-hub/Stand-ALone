/**
 * The drawer's "การเชื่อมต่อ" tab: which port of which device each cable joins.
 * - the route up (this device → its switch → … → the firewall), each hop opens that device
 * - a switch / patch panel with a port count: a grid of ports 1…N (free / used + what is on the far end)
 * - the cable list; IT Support and up add, edit and stop using cables, and set the port count
 * - "ดาวน์โหลด Excel ผังพอร์ต"
 * Nothing here moves or changes the device itself (the port count is kept with the device).
 */
import { ApiError } from "../api/client";
import { type AssetLinks, type LinkSide, type Medium, networkApi } from "../api/network";
import { searchApi } from "../api/search";
import type { Asset } from "../api/types";
import { h } from "../lib/dom";
import { STATUS_TH } from "../lib/status";
import { button } from "./kit";
import "../styles/links-tab.css";

/** types that have numbered ports to map (a patch panel is kept as "other") */
const PORTED = new Set(["switch", "router", "firewall", "fiber", "other"]);
export const MEDIUM_TH: Record<Medium, string> = { utp: "UTP (สาย LAN)", fiber: "Fiber", other: "อื่น ๆ" };

interface Opts {
  asset: Asset;
  canEdit: boolean;
  /** open another device in the drawer */
  onOpen: (assetId: string) => void;
  /** the devices on the other end of this one's cables (the plan highlights them) */
  onPeers?: (assetIds: string[]) => void;
  /** the port count was saved: the device's version moved on */
  onAssetChanged?: () => void;
}

/** the form's state: adding a new cable, or editing one seen from this device */
interface Draft { editing: LinkSide | null; port: string; peerId: string; peerName: string; peerPort: string; medium: Medium; vlan: string; note: string }
const blank = (port = ""): Draft => ({ editing: null, port, peerId: "", peerName: "", peerPort: "", medium: "utp", vlan: "", note: "" });

const statusWord = (s: string | null) => (s ? STATUS_TH[s as keyof typeof STATUS_TH] ?? s : "");

export function createLinksTab(o: Opts): HTMLElement {
  const el = h("div", { class: "links-tab" }, h("p", { class: "note" }, "กำลังโหลดสายเชื่อมต่อ…"));
  let data: AssetLinks | null = null;
  let draft: Draft | null = null;
  let armed: string | null = null; // the cable whose "เลิกใช้" waits for a second click
  let msg = "";
  let asked = 0;

  const fail = (e: unknown, fallback: string) => { msg = e instanceof ApiError ? e.message : fallback; paint(); };

  async function load(): Promise<void> {
    const my = ++asked;
    try {
      const d = await networkApi.ofAsset(o.asset.id);
      if (my !== asked) return;
      data = d;
      o.onPeers?.(d.links.map((l) => l.peer_id));
      paint();
    } catch (e) {
      if (my !== asked) return;
      el.replaceChildren(h("p", { class: "err", role: "alert" }, e instanceof ApiError ? e.message : "โหลดสายเชื่อมต่อไม่ได้"));
    }
  }

  async function act(fn: () => Promise<unknown>, fallback: string): Promise<boolean> {
    try {
      await fn();
      msg = "";
      await load();
      return true;
    } catch (e) {
      fail(e, fallback);
      return false;
    }
  }

  function open(id: string, label: string, ...cls: string[]): HTMLElement {
    const b = h("button", { type: "button", class: ["lk-open", ...cls].join(" "), "data-open": id }, label);
    b.addEventListener("click", () => o.onOpen(id));
    return b;
  }

  function route(d: AssetLinks): HTMLElement | null {
    if (d.route.length < 2) return null;
    const parts: Node[] = [];
    d.route.forEach((hop, i) => {
      if (i > 0) parts.push(h("span", { class: "lk-arrow", "aria-hidden": "true" }, "→"));
      const label = hop.port_in ? `${hop.name} พอร์ต ${hop.port_in}` : hop.name;
      parts.push(i === 0 ? h("b", {}, hop.name) : open(hop.asset_id, label));
    });
    return h("p", { class: "lk-route", "data-route": "" }, h("span", { class: "lk-k" }, "เส้นทาง"), ...parts);
  }

  function ports(d: AssetLinks): HTMLElement | null {
    if (!d.port_count) return null;
    const used = d.ports.filter((p) => p.link_id).length;
    return h("section", { class: "lk-ports-wrap" },
      h("h3", {}, `ผังพอร์ต · ใช้ ${used} / ${d.port_count}`),
      h("div", { class: "lk-ports", role: "list" }, ...d.ports.map((p) => {
        const title = p.peer_name ? `พอร์ต ${p.port}: ${p.peer_name}${p.peer_port ? ` (${p.peer_port})` : ""}${p.peer_status ? ` · ${statusWord(p.peer_status)}` : ""}`
          : `พอร์ต ${p.port}: ว่าง`;
        const b = h("button", { type: "button", role: "listitem", "data-port": p.port, "data-used": String(!!p.link_id),
          "data-status": p.peer_status ?? "", title, "aria-label": title },
        h("b", {}, p.port), h("small", {}, p.peer_name ?? ""));
        b.addEventListener("click", () => {
          if (p.peer_id) o.onOpen(p.peer_id);
          else if (o.canEdit) { draft = blank(p.port); msg = ""; paint(); }
        });
        return b;
      })));
  }

  function row(l: LinkSide): HTMLElement {
    const acts: Node[] = [];
    if (o.canEdit) {
      const edit = button({ label: "แก้ไข", size: "sm", variant: "ghost", onClick: () => {
        draft = { editing: l, port: l.port ?? "", peerId: l.peer_id, peerName: l.peer_name, peerPort: l.peer_port ?? "",
          medium: l.medium, vlan: l.vlan ?? "", note: l.note };
        armed = null; msg = ""; paint();
      } });
      const sure = armed === l.id;
      const rm = button({ label: sure ? "ยืนยันเลิกใช้" : "เลิกใช้", size: "sm", variant: sure ? "danger" : "ghost", onClick: () => {
        if (!sure) { armed = l.id; paint(); return; }
        armed = null;
        void act(() => networkApi.remove(l.id, l.version), "เลิกใช้สายไม่ได้");
      } });
      rm.dataset["remove"] = l.id;
      acts.push(edit, rm);
    }
    const extra = [MEDIUM_TH[l.medium], l.vlan ? `VLAN ${l.vlan}` : "", l.note].filter(Boolean).join(" · ");
    return h("li", { "data-link": l.id },
      h("span", { class: "lk-port" }, l.port ?? "—"),
      h("span", { class: "lk-peer" },
        open(l.peer_id, l.peer_name),
        l.peer_port ? h("small", {}, ` พอร์ต ${l.peer_port}`) : null,
        l.peer_status ? h("i", { class: "dot " + l.peer_status, title: statusWord(l.peer_status), "aria-label": statusWord(l.peer_status) }) : null,
        extra ? h("small", { class: "lk-extra" }, extra) : null),
      acts.length ? h("span", { class: "lk-acts" }, ...acts) : null);
  }

  function form(d: Draft): HTMLElement {
    const editing = d.editing;
    const input = (name: string, label: string, value: string, attrs: Record<string, string> = {}) => {
      const i = h("input", { name, value, autocomplete: "off", ...attrs }) as HTMLInputElement;
      i.addEventListener("input", () => { (d as unknown as Record<string, string>)[name] = i.value; });
      return h("label", {}, h("span", {}, label), i);
    };
    // the far end: chosen by search when adding; fixed when editing (stop using the cable and add a new one instead)
    const peer = editing ? h("p", { class: "lk-fixed" }, "ปลายทาง: ", h("b", {}, d.peerName)) : peerPicker(d);
    const medium = h("select", { name: "medium" }, ...(Object.keys(MEDIUM_TH) as Medium[]).map((m) =>
      h("option", { value: m, selected: m === d.medium }, MEDIUM_TH[m]))) as HTMLSelectElement;
    medium.addEventListener("change", () => { d.medium = medium.value as Medium; });
    const save = button({ label: editing ? "บันทึก" : "เพิ่มสาย", variant: "primary", type: "submit" });
    const cancel = button({ label: "ยกเลิก", variant: "ghost", onClick: () => { draft = null; msg = ""; paint(); } });
    const f = h("form", { class: "lk-form", "aria-label": editing ? "แก้สาย" : "เพิ่มสาย" },
      h("h3", {}, editing ? "แก้สาย" : "เพิ่มสาย"),
      input("port", editing?.end === "b" ? "พอร์ตของอุปกรณ์นี้ (ไม่บังคับ)" : "พอร์ตของอุปกรณ์นี้", d.port, editing?.end === "b" ? {} : { required: "" }),
      peer,
      input("peerPort", "พอร์ตปลายทาง (ไม่บังคับ)", d.peerPort),
      h("label", {}, h("span", {}, "ชนิดสาย"), medium),
      input("vlan", "VLAN", d.vlan),
      input("note", "หมายเหตุ", d.note),
      h("div", { class: "row" }, save, cancel)) as HTMLFormElement;
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!editing && !d.peerId) { msg = "เลือกอุปกรณ์ปลายทางก่อน"; paint(); return; }
      const opt = (v: string) => (v.trim() ? v.trim() : null);
      const run = editing
        ? () => networkApi.update(editing.id, editing.end === "a"
          ? { version: editing.version, a_port: d.port.trim(), b_port: opt(d.peerPort), medium: d.medium, vlan: opt(d.vlan), note: d.note }
          : { version: editing.version, b_port: opt(d.port), a_port: d.peerPort.trim(), medium: d.medium, vlan: opt(d.vlan), note: d.note })
        : () => networkApi.create({ a_asset_id: o.asset.id, a_port: d.port.trim(), b_asset_id: d.peerId, b_port: opt(d.peerPort),
          medium: d.medium, vlan: opt(d.vlan), note: d.note });
      save.setLoading(true);
      void act(run, editing ? "แก้สายไม่ได้" : "เพิ่มสายไม่ได้").then((ok) => { if (ok) { draft = null; paint(); } else save.setLoading(false); });
    });
    return f;
  }

  function peerPicker(d: Draft): HTMLElement {
    const q = h("input", { name: "peer", type: "search", autocomplete: "off", value: d.peerName,
      placeholder: "ค้นหาอุปกรณ์ปลายทาง (ชื่อ / รหัส / IP)", "aria-label": "ค้นหาอุปกรณ์ปลายทาง" }) as HTMLInputElement;
    const hits = h("div", { class: "lk-hits", role: "listbox", "aria-label": "อุปกรณ์ที่พบ" });
    let my = 0;
    q.addEventListener("input", () => {
      d.peerId = ""; d.peerName = q.value;
      const text = q.value.trim();
      const n = ++my;
      if (text.length < 2) { hits.replaceChildren(); return; }
      searchApi.find(text, 6).then((found) => {
        if (n !== my) return;
        hits.replaceChildren(...found.filter((a) => a.id !== o.asset.id).map((a) => {
          const b = h("button", { type: "button", role: "option", "data-hit": a.id }, a.name,
            h("small", {}, [a.asset_code, a.ip_address, a.floor_name].filter(Boolean).map((v) => ` ${v}`).join("")));
          b.addEventListener("click", () => { d.peerId = a.id; d.peerName = a.name; q.value = a.name; hits.replaceChildren(); });
          return b;
        }));
      }).catch(() => hits.replaceChildren());
    });
    return h("label", { class: "lk-peer-pick" }, h("span", {}, "อุปกรณ์ปลายทาง"), q, hits);
  }

  function portCount(d: AssetLinks): HTMLElement {
    const n = h("input", { name: "port_count", type: "number", min: "0", max: "96", value: String(d.port_count || ""),
      placeholder: "เช่น 24", "aria-label": "จำนวนพอร์ต" }) as HTMLInputElement;
    const save = button({ label: "ตั้งจำนวนพอร์ต", size: "sm", variant: "secondary", onClick: () => {
      const v = Number(n.value || 0);
      if (!Number.isInteger(v) || v < 0 || v > 96) { msg = "จำนวนพอร์ต 0–96"; paint(); return; }
      void act(() => networkApi.setPorts(o.asset.id, v), "ตั้งจำนวนพอร์ตไม่ได้").then((ok) => { if (ok) o.onAssetChanged?.(); });
    } });
    return h("div", { class: "lk-count row" }, h("label", {}, h("span", {}, "จำนวนพอร์ต (Switch / Patch panel)"), n), save);
  }

  function paint(): void {
    const d = data;
    if (!d) return;
    const parts: (Node | null)[] = [route(d), ports(d)];
    if (msg) parts.push(h("p", { class: "err", role: "alert" }, msg));
    parts.push(d.links.length
      ? h("ul", { class: "lk-list", "aria-label": "สายของอุปกรณ์นี้" }, ...d.links.map(row))
      : h("p", { class: "note" }, "ยังไม่ได้บันทึกสายของอุปกรณ์นี้"));
    if (o.canEdit) {
      if (draft) parts.push(form(draft));
      else parts.push(h("div", { class: "row lk-acts-main" },
        button({ label: "เพิ่มสาย", icon: "plus", size: "sm", variant: "secondary", onClick: () => { draft = blank(); msg = ""; paint(); } })));
      if (PORTED.has(o.asset.type_code) || d.port_count) parts.push(portCount(d));
    }
    if (d.links.length || d.port_count) {
      parts.push(h("a", { class: "lk-xlsx", href: networkApi.portsXlsxUrl(o.asset.id), download: "" }, "ดาวน์โหลด Excel ผังพอร์ต"));
    }
    el.replaceChildren(...parts.filter((x): x is Node => x !== null));
  }

  void load();
  return el;
}
