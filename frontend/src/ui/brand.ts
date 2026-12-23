import logoUrl from "../assets/logo.svg";
import { BRAND } from "../lib/branding";
import { h } from "../lib/dom";

/** Company logo + product name (header and login). */
export function brand(size: "md" | "lg" = "md"): HTMLElement {
  const [w, hgt] = size === "lg" ? [91, 48] : [61, 32]; // logo box is 320×169 (assets/logo.svg)
  return h("div", { class: "brand" + (size === "lg" ? " brand-lg" : "") },
    h("img", { src: logoUrl, alt: "", width: w, height: hgt, class: "brand-logo", decoding: "async" }),
    h("div", { class: "brand-text" }, h("b", {}, BRAND.appName), h("small", {}, BRAND.company)));
}
