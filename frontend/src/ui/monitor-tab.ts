/**
 * The drawer's "การตรวจ" tab: uptime and latency charts, the device's checks
 * (add / edit / switch off / delete / run now) and maintenance windows. Changing anything needs
 * `monitoring.config`; the API checks again. Text from the database is set as text.
 */
import { errText } from "../api/client";
import { type Check, type CheckInput, type MaintenanceWindow, checksApi, windowsApi } from "../api/monitor";
import type { Asset } from "../api/types";
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { button, segmented } from "./kit";
import { latencyChart, uptimeChart } from "./kit/chart/hourly";
import { windowForm, windowRow } from "./maintenance";

const KIND_TH: Record<Check["kind"], string> = { icmp: "ping", tcp: "TCP", http: "HTTP", zabbix: "Zabbix" };
const label = (c: Check) => `${KIND_TH[c.kind]} ${c.target}${c.port ? ":" + c.port : ""}${c.kind === "http" ? c.path ?? "/" : ""}`;

export function createMonitorTab(o: { asset: Asset; canConfig: boolean; onChanged: () => void }): HTMLElement {
  const a = o.asset;
  let checks: Check[] = [];
  let windows: MaintenanceWindow[] = [];
  let hours = 24;
  let editing: Check | "new" | null = null;
  const lastRun = new Map<string, string>();

  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const say = (t: string | null) => { msg.textContent = t ?? ""; msg.hidden = !t; };
  const charts = h("div", { class: "mon-charts" }, h("p", { class: "note" }, "กำลังโหลด…"));
  const list = h("div", { class: "chk-list" });
  const formHost = h("div");
  const winList = h("div", { class: "mw-list" });
  const el = h("div", { class: "mon-tab" });

  async function act(fn: () => Promise<unknown>, changed = true): Promise<void> {
    say(null);
    try {
      await fn();
      if (changed) o.onChanged();
      await load();
    } catch (e) {
      say(errText(e));
    }
  }

  // ---- charts
  async function loadCharts(): Promise<void> {
    try {
      const m = await checksApi.metrics(a.id, hours);
      const now = new Date();
      charts.replaceChildren(
        h("p", { class: "mon-kpi", "data-uptime": "" }, h("b", {}, m.uptime_pct === null ? "—" : `${m.uptime_pct.toFixed(1)}%`),
          h("span", {}, ` พร้อมใช้งาน ${hours === 24 ? "24 ชม." : "7 วัน"} (${m.ok_samples}/${m.samples} ครั้ง)`)),
        h("figure", {}, h("figcaption", {}, "ความพร้อมใช้งานรายชั่วโมง"), uptimeChart(m.points, hours, now)),
        h("figure", {}, h("figcaption", {}, "เวลาตอบสนองเฉลี่ย"), latencyChart(m.points, hours, now)));
    } catch (e) {
      charts.replaceChildren(h("p", { class: "err" }, errText(e)));
    }
  }
  const range = segmented({ label: "ช่วงเวลา", value: "24", options: [{ value: "24", label: "24 ชม." }, { value: "168", label: "7 วัน" }],
    onChange: (v) => { hours = Number(v); void loadCharts(); } });

  // ---- checks
  function checkRow(c: Check): HTMLElement {
    if (c.kind === "zabbix") // paired on the connections page; nothing here to run or change
      return h("div", { class: "chk", "data-check": c.id },
        h("div", { class: "chk-head" }, h("b", {}, `สถานะจาก Zabbix (host ${c.target})`)),
        h("small", {}, `รับผลจาก Zabbix ทุก ${c.interval_s} วิ · ping ของเครื่องนี้ปิดไว้ระหว่างจับคู่ · ยกเลิกคู่ได้ที่ ข้อมูล → การเชื่อมต่อ`));
    const meta = `ทุก ${c.interval_s} วิ · ล่มเมื่อพลาด ${c.fail_threshold} ครั้งติดกัน · ช้าเมื่อเกิน ${c.warn_latency_ms} ms`;
    const row = h("div", { class: "chk" + (c.enabled ? "" : " off"), "data-check": c.id },
      h("div", { class: "chk-head" }, h("b", { class: "mono" }, label(c)), c.enabled ? null : h("span", { class: "tag off" }, "ปิดอยู่")),
      h("small", {}, meta));
    const result = lastRun.get(c.id);
    if (result) row.append(h("small", { class: "chk-result" }, result));
    if (!o.canConfig) return row;
    const on = h("input", { type: "checkbox", "data-act": "enabled", "aria-label": `เปิดการตรวจ ${label(c)}` });
    on.checked = c.enabled;
    on.addEventListener("click", () => void act(() => checksApi.update(c.id, { version: c.version, enabled: on.checked })));
    const run = button({ label: "ตรวจตอนนี้", size: "sm", variant: "secondary", onClick: () => {
      run.setLoading(true);
      void act(async () => {
        const r = await checksApi.run(c.id);
        lastRun.set(c.id, `${r.ok ? "✓" : "✗"} ${r.detail}${r.latency_ms !== null ? ` (${r.latency_ms} ms)` : ""} · ${dateTime(r.at)}`);
      }).finally(() => run.setLoading(false));
    } });
    run.dataset["act"] = "run";
    const edit = button({ label: "แก้", size: "sm", variant: "ghost", onClick: () => { editing = c; renderForm(); } });
    edit.dataset["act"] = "edit";
    let armed = false;
    const del = button({ label: "ลบ", size: "sm", variant: "ghost", onClick: () => {
      if (!armed) { armed = true; const l = del.querySelector(".k-btn-label"); if (l) l.textContent = "ยืนยันลบ?"; del.dataset["variant"] = "danger"; return; }
      void act(() => checksApi.remove(c.id, c.version));
    } });
    del.dataset["act"] = "delete";
    row.append(h("div", { class: "chk-acts" }, h("label", { class: "switch" }, on, h("span", {}, "เปิด")), run, edit, del));
    return row;
  }

  function renderForm(): void {
    if (!editing) { formHost.replaceChildren(); return; }
    const c = editing === "new" ? null : editing;
    const num = (name: string, v: number, min: number, max: number, unit: string) =>
      h("label", {}, h("span", {}, unit), h("input", { name, type: "number", min: String(min), max: String(max), value: String(v), required: true, class: "k-control" }));
    const kind = h("select", { name: "kind", class: "k-control" }, ...(["icmp", "tcp", "http"] as const).map((k) =>
      h("option", { value: k, selected: (c?.kind ?? "icmp") === k }, KIND_TH[k])));
    const target = h("input", { name: "target", class: "k-control mono", maxlength: "253", value: c?.target ?? "",
      placeholder: a.ip_address ?? "IP หรือ hostname", autocomplete: "off" });
    const port = h("input", { name: "port", type: "number", min: "1", max: "65535", class: "k-control", value: c?.port ? String(c.port) : "" });
    const path = h("input", { name: "path", class: "k-control mono", maxlength: "512", value: c?.path ?? "", placeholder: "/" });
    const err = h("p", { class: "err", role: "alert" });
    const submit = button({ label: c ? "บันทึก" : "เพิ่มการตรวจ", variant: "primary", size: "sm", type: "submit" });
    const f = h("form", { class: "check-form form" },
      h("div", { class: "grid2" }, h("label", {}, h("span", {}, "วิธีตรวจ"), kind), h("label", {}, h("span", {}, "เป้าหมาย"), target),
        h("label", {}, h("span", {}, "พอร์ต (TCP/HTTP)"), port), h("label", {}, h("span", {}, "path (HTTP)"), path),
        num("interval_s", c?.interval_s ?? 60, 30, 86400, "ตรวจทุก (วินาที, อย่างน้อย 30)"),
        num("fail_threshold", c?.fail_threshold ?? 3, 1, 20, "ล่มเมื่อพลาดติดกัน (ครั้ง)"),
        num("warn_latency_ms", c?.warn_latency_ms ?? 200, 1, 60000, "ช้าเมื่อเกิน (ms)")),
      err, h("div", { class: "acts" }, button({ label: "ยกเลิก", size: "sm", variant: "ghost", onClick: () => { editing = null; renderForm(); } }), submit));
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const body: CheckInput = { kind: kind.value as Check["kind"] };
      if (target.value.trim()) body.target = target.value.trim();
      if (port.value) body.port = Number(port.value);
      if (kind.value === "http" && path.value.trim()) body.path = path.value.trim();
      for (const k of ["interval_s", "fail_threshold", "warn_latency_ms"] as const) {
        body[k] = Number((f.querySelector(`[name=${k}]`) as HTMLInputElement).value);
      }
      submit.setLoading(true);
      err.textContent = "";
      (c ? checksApi.update(c.id, { ...body, version: c.version }) : checksApi.create(a.id, body))
        .then(async () => { editing = null; renderForm(); o.onChanged(); await load(); })
        .catch((x: unknown) => { err.textContent = errText(x); })
        .finally(() => submit.setLoading(false));
    });
    formHost.replaceChildren(f);
    kind.focus();
  }

  async function load(): Promise<void> {
    try {
      const [c, w] = await Promise.all([checksApi.list(a.id), windowsApi.active()]);
      checks = c;
      windows = w.filter((x) => x.asset_id === a.id);
    } catch (e) {
      say(errText(e));
    }
    list.replaceChildren(...(checks.length ? checks.map(checkRow)
      : [h("p", { class: "note" }, a.ip_address ? "ยังไม่ได้ตั้งการตรวจ" : "ยังไม่ได้ตั้งการตรวจ — ใส่ IP ที่แท็บทรัพย์สินก่อน หรือระบุเป้าหมายเอง")]));
    winList.replaceChildren(...(windows.length ? windows.map((w) => windowRow(w, o.canConfig, act)) : [h("p", { class: "note" }, "ไม่มีช่วงปิดปรับปรุง")]));
    void loadCharts();
  }

  const add = o.canConfig ? button({ label: "เพิ่มการตรวจ", icon: "plus", size: "sm", variant: "secondary", id: "check-add",
    onClick: () => { editing = "new"; renderForm(); } }) : null;
  el.append(msg,
    h("section", {}, h("div", { class: "mon-h" }, h("h3", {}, "สถิติ"), range.el), charts),
    h("section", {}, h("div", { class: "mon-h" }, h("h3", {}, "การตรวจ"), add), list, formHost),
    h("section", {}, h("h3", {}, "ช่วงปิดปรับปรุง"), winList, o.canConfig ? windowForm({ asset_id: a.id }, act) : null));
  void load();
  return el;
}
