/** Modal dialogs shared by every page: a title, a close button, a body and a footer. */
import { h } from "../../lib/dom";
import { iconButton } from "./index";
import "../../styles/dialog.css";

/** a titled block of a dialog's fields, two columns wide */
export function formGroup(title: string, ...fields: Node[]): HTMLElement {
  return h("fieldset", { class: "lic-group" }, h("legend", {}, title), ...fields);
}

export function dialog(title: string, content: Node[], foot: Node[]): HTMLDialogElement {
  const x = iconButton({ icon: "x", label: "ปิด" });
  const dlg = h("dialog", { class: "ma-dlg lic-dlg", "aria-label": title },
    h("header", { class: "ma-dlg-head" }, h("h2", {}, title), x),
    h("div", { class: "ma-dlg-body" }, ...content),
    h("footer", { class: "ma-dlg-foot" }, ...foot)) as HTMLDialogElement;
  x.addEventListener("click", () => close(dlg));
  revealErrors(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.addEventListener("cancel", () => dlg.remove());
  document.body.append(dlg);
  if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
  return dlg;
}

/** an error written at the end of a long form scrolls into view - below the fold it looked like nothing happened */
export function revealErrors(root: HTMLElement): void {
  new MutationObserver(() => root.querySelector<HTMLElement>(".err:not(:empty)")?.scrollIntoView?.({ block: "nearest" }))
    .observe(root, { childList: true, subtree: true, characterData: true });
}

export function close(dlg: HTMLDialogElement): void {
  if (dlg.open && typeof dlg.close === "function") dlg.close();
  dlg.remove();
}
