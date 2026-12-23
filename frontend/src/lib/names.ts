/** q-name-th-en: an employee's name in Thai and/or English. Thai is said first; the English name goes under it. */
import { h } from "./dom";
import "../styles/names.css";

export interface Named { full_name: string; full_name_en?: string }
/** the one name to say: Thai, else English */
export const nameOf = (p: Named): string => p.full_name || p.full_name_en || "";
/** both names, for search */
export const nameWords = (p: Named): string => `${p.full_name} ${p.full_name_en ?? ""}`;
/** the English name as a second line, only when there is a Thai name above it */
export const nameEn = (p: Named): HTMLElement | null =>
  p.full_name && p.full_name_en ? h("small", { class: "name-en", lang: "en" }, p.full_name_en) : null;
