/**
 * Admin page: people, their role, and account state.
 * The API enforces every rule (user.manage, LAST_ADMIN, SELF_CHANGE); this page only shows the outcome.
 * User-provided text (names, e-mail) is always set as text, never markup.
 */
import type { Role, User } from "../api/auth";
import { errText } from "../api/client";
import { type Site, sitesApi } from "../api/sites";
import { type AdminUser, usersApi } from "../api/users";
import { th } from "../i18n/th";
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { button, field, icon, iconButton, skeleton } from "../ui/kit";
import { close as closeDlg, dialog } from "../ui/kit/dialog";

const ROLES: Role[] = ["admin", "it_system", "it_support", "it_operator"];
const LIMITABLE: Role[] = ["it_support", "it_operator"]; // Admin / IT System always see every site


export function createUsersPage(o: { me: User; onClose: () => void }): { el: HTMLElement; refresh(): Promise<void> } {
  let users: AdminUser[] = [];
  let sites: Site[] = []; // open sites, for "ไซต์ที่ดูแล"
  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const secret = h("div", { class: "temp-pass", role: "status", hidden: true });
  const done = h("p", { class: "done", role: "status", hidden: true });
  const body = h("div", { class: "users-body" }, skeleton(4));
  const formHost = h("div");

  const say = (text: string | null) => { msg.textContent = text ?? ""; msg.hidden = !text; done.hidden = true; };
  const showSecret = (who: string, pass: string) => {
    secret.replaceChildren(
      h("b", {}, `รหัสผ่านชั่วคราวของ ${who}`),
      h("code", {}, pass),
      h("p", {}, "แสดงครั้งเดียว — แจ้งให้เจ้าของบัญชีทราบ ระบบจะให้เปลี่ยนรหัสเมื่อ login ครั้งแรก"),
      button({ label: "คัดลอก", icon: "check", size: "sm", onClick: () => void navigator.clipboard?.writeText(pass) }),
    );
    secret.hidden = false;
  };

  async function act(fn: () => Promise<unknown>): Promise<void> {
    say(null);
    try {
      await fn();
    } catch (e) {
      say(errText(e));
    }
    await refresh();
  }

  function roleCell(u: AdminUser): Node {
    if (u.id === o.me.id) return h("span", {}, th.roles[u.role]); // never your own (SELF_CHANGE)
    const sel = h("select", { class: "k-control", "aria-label": `role ของ ${u.display_name}` },
      ...ROLES.map((r) => h("option", { value: r, selected: r === u.role }, th.roles[r])));
    sel.addEventListener("change", () => void act(() => usersApi.update(u.id, { role: sel.value as Role })));
    return sel;
  }

  /** the sites an IT Support / Operator works on - none = every site; the server keeps them there */
  function sitesCell(u: AdminUser): Node[] {
    if (!LIMITABLE.includes(u.role) || sites.length < 2) return [];
    const names = (u.site_ids ?? []).map((id) => sites.find((x) => x.id === id)?.name ?? "ไซต์ที่ปิดแล้ว");
    const b = button({ label: `ไซต์: ${names.length ? names.join(", ") : "ทุกไซต์"}`, icon: "map", size: "sm", variant: "ghost",
      onClick: () => pickSites(u) });
    b.dataset["act"] = "sites";
    return [b];
  }

  function pickSites(u: AdminUser): void {
    const boxes = sites.map((x) => h("input", { type: "checkbox", name: "site", value: x.id, checked: (u.site_ids ?? []).includes(x.id) }) as HTMLInputElement);
    const save = button({ label: "บันทึก", icon: "check", variant: "primary", onClick: () => {
      closeDlg(dlg);
      void act(() => usersApi.update(u.id, { site_ids: boxes.filter((c) => c.checked).map((c) => c.value) }));
    } });
    save.dataset["act"] = "save-sites";
    const dlg = dialog(`ไซต์ที่ ${u.display_name} ดูแล`, [
      h("p", { class: "note" }, "ไม่เลือก = ทุกไซต์ · เลือกแล้ว เห็นและแก้ได้เฉพาะอุปกรณ์ของไซต์ที่เลือก"),
      ...boxes.map((c, i) => h("label", { class: "lic-check" }, c, h("span", {}, sites[i]?.name ?? "")))],
    [button({ label: "ยกเลิก", variant: "ghost", onClick: () => closeDlg(dlg) }), save]);
    dlg.dataset["dialog"] = "user-sites";
  }

  function stateCell(u: AdminUser): Node {
    const tags: Node[] = [];
    tags.push(h("span", { class: "tag " + (u.is_active ? "ok" : "off") }, u.is_active ? "ใช้งาน" : "ปิดบัญชี"));
    if (u.locked) tags.push(h("span", { class: "tag warn" }, "ถูกล็อก"));
    if (u.auth_source === "ad") tags.push(h("span", { class: "tag" }, "บัญชีบริษัท"));
    if (u.must_change_password) tags.push(h("span", { class: "tag" }, "รอเปลี่ยนรหัส"));
    //, decided by the server: active < 5 min, idle 5–30 min
    if (u.presence === "active") tags.push(h("span", { class: "tag live" }, "ออนไลน์"));
    else if (u.presence === "idle") tags.push(h("span", { class: "tag" }, "ว่าง"));
    return h("span", { class: "tags" }, ...tags);
  }

  function actions(u: AdminUser): Node {
    const out: Node[] = [];
    if (u.locked) {
      const b = button({ label: "ปลดล็อก", size: "sm", variant: "ghost", onClick: () => void act(() => usersApi.unlock(u.id)) });
      b.dataset["act"] = "unlock";
      out.push(b);
    }
    let armed = false;
    const reset = button({ label: "รีเซ็ตรหัสผ่าน", size: "sm", variant: "ghost", onClick: () => {
      if (!armed) { // second click confirms: a reset signs the person out everywhere
        armed = true;
        const label = reset.querySelector(".k-btn-label");
        if (label) label.textContent = "ยืนยันรีเซ็ต?";
        reset.dataset["variant"] = "danger";
        return;
      }
      void act(async () => showSecret(u.display_name, (await usersApi.resetPassword(u.id)).temporary_password));
    } });
    reset.dataset["act"] = "reset";
    out.push(reset);
    if (u.mfa_enabled) { // a lost phone — they set it up again at their next sign-in
      let armedMfa = false;
      const mfa = button({ label: "รีเซ็ต 2FA", size: "sm", variant: "ghost", onClick: () => {
        if (!armedMfa) {
          armedMfa = true;
          const label = mfa.querySelector(".k-btn-label");
          if (label) label.textContent = "ยืนยันรีเซ็ต 2FA?";
          mfa.dataset["variant"] = "danger";
          return;
        }
        void act(async () => {
          await usersApi.resetMfa(u.id);
          done.textContent = `รีเซ็ต 2FA ของ ${u.display_name} แล้ว — ออกจากระบบทุกเครื่อง และต้องตั้ง Microsoft Authenticator ใหม่`;
          done.hidden = false;
        });
      } });
      mfa.dataset["act"] = "reset-mfa";
      out.push(mfa);
    }
    if (u.id !== o.me.id) { // Microsoft's sign-in or this system's password (the server keeps one local admin)
      const ad = u.auth_source === "ad";
      const src = button({ label: ad ? "ใช้รหัสผ่านในระบบ" : "ใช้บัญชีบริษัท", size: "sm", variant: "ghost",
        onClick: () => void act(() => usersApi.update(u.id, { auth_source: ad ? "local" : "ad" })) });
      src.dataset["act"] = "auth-source";
      out.push(src);
    }
    if (u.id !== o.me.id) {
      const b = button({ label: u.is_active ? "ปิดบัญชี" : "เปิดบัญชี", size: "sm", variant: u.is_active ? "danger" : "secondary",
        onClick: () => void act(() => usersApi.update(u.id, { is_active: !u.is_active })) });
      b.dataset["act"] = "active";
      out.push(b);
    }
    return h("span", { class: "row-acts" }, ...out);
  }

  function render(): void {
    const rows = users.map((u) => h("tr", { "data-username": u.username, class: u.is_active ? "" : "inactive" },
      h("td", {}, h("b", {}, u.display_name), h("small", {}, u.username + (u.email ? " · " + u.email : ""))),
      h("td", {}, roleCell(u), ...sitesCell(u)),
      h("td", {}, stateCell(u)),
      h("td", {}, h("span", { class: "tag " + (u.mfa_enabled ? "ok" : "off"), "data-mfa": "" },
        u.mfa_enabled ? `ตั้งแล้ว · รหัสสำรองเหลือ ${u.backup_codes_left ?? 0}` : "ยังไม่ตั้ง")),
      h("td", { class: "num" }, dateTime(u.last_login_at)),
      h("td", {}, actions(u))));
    body.replaceChildren(h("table", { class: "users-table" },
      h("thead", {}, h("tr", {}, ...["ชื่อ", "Role", "สถานะ", "2FA", "เข้าระบบล่าสุด", ""].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, ...rows)));
  }

  async function refresh(): Promise<void> {
    try {
      [users, sites] = await Promise.all([usersApi.list(),
        sitesApi.list().then((all) => all.filter((x) => x.status === "active")).catch(() => [])]); // sites: only to limit
      render();
    } catch (e) {
      say(errText(e));
    }
  }

  function openForm(): void {
    const username = h("input", { name: "username", required: true, autocomplete: "off", maxlength: "64",
      pattern: "[A-Za-z0-9._\\-]{2,64}" });
    const name = h("input", { name: "display_name", required: true, maxlength: "128" });
    const email = h("input", { name: "email", type: "email", maxlength: "254" });
    const role = h("select", { name: "role" }, ...ROLES.map((r) => h("option", { value: r, selected: r === "it_operator" }, th.roles[r])));
    const submit = button({ label: "สร้างผู้ใช้", icon: "check", variant: "primary", type: "submit" });
    const form = h("form", { class: "card form users-form", "aria-label": "เพิ่มผู้ใช้" },
      h("div", { class: "grid2" },
        field({ label: "ชื่อผู้ใช้ (ใช้ login)", control: username, hint: "a–z, 0–9, จุด, ขีด" }).el,
        field({ label: "ชื่อที่แสดง", control: name }).el,
        field({ label: "อีเมล (ไม่บังคับ)", control: email }).el,
        field({ label: "Role", control: role }).el),
      h("div", { class: "acts" }, button({ label: "ยกเลิก", variant: "ghost", onClick: () => formHost.replaceChildren() }), submit));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      submit.setLoading(true);
      void act(async () => {
        const r = await usersApi.create({ username: username.value, display_name: name.value, role: role.value as Role,
          ...(email.value ? { email: email.value } : {}) });
        formHost.replaceChildren();
        showSecret(r.user.display_name, r.temporary_password);
      }).finally(() => submit.setLoading(false));
    });
    formHost.replaceChildren(form);
    username.focus();
  }

  const close = iconButton({ icon: "x", label: "ปิดหน้าผู้ใช้", onClick: () => o.onClose() });
  const add = button({ label: "เพิ่มผู้ใช้", icon: "plus", variant: "primary", size: "sm", id: "user-add", onClick: openForm });
  const el = h("section", { class: "page users-page", "aria-labelledby": "users-title" },
    h("header", { class: "page-head" }, h("span", { class: "page-icon" }, icon("users", { size: 20 })),
      h("h2", { id: "users-title", tabindex: "-1" }, "ผู้ใช้และสิทธิ์"), h("span", { class: "sp" }), add, close),
    msg, done, secret, formHost, body);
  return { el, refresh };
}
