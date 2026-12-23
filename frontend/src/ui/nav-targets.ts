/**
 * Places the header search can take you to (Q17): pages, sections inside a page, floors. The shell builds the
 * list from what the user may open; this only says which ones a question matches, best first.
 *
 * Matching, per word of the question (every word must match somewhere):
 * - a whole word of the name (5) beats the start of one (4); Thai, written without spaces, also matches inside
 *   a word of the name (3);
 * - then the hint and the extra words the same way (2, or 1 inside a Thai word).
 * Latin words only match from the start of a word, so "ma" finds "MA" but not "format".
 */
import type { IconName } from "./kit";

export interface NavTarget {
  id: string;
  label: string;
  /** where it is, shown under the name: "รายงาน", "ผู้ดูแลระบบ" */
  hint: string;
  icon: IconName;
  /** other names people may type: English, form codes, old menu names */
  words: string[];
}

const MAX = 5;
const THAI = /[฀-๿]/;
const split = (s: string) => s.toLowerCase().split(/[\s()/:,·]+/).filter(Boolean);

function scoreWord(token: string, label: string[], other: string[]): number {
  if (label.includes(token)) return 5;
  if (label.some((w) => w.startsWith(token))) return 4;
  const thai = THAI.test(token);
  if (thai && label.some((w) => w.includes(token))) return 3;
  if (other.some((w) => w.startsWith(token))) return 2;
  if (thai && other.some((w) => w.includes(token))) return 1;
  return 0;
}

export function matchTargets(q: string, targets: readonly NavTarget[], max = MAX): NavTarget[] {
  const tokens = split(q);
  if (!tokens.length) return [];
  const scored: { t: NavTarget; score: number; i: number }[] = [];
  targets.forEach((t, i) => {
    const label = split(t.label);
    const other = [...split(t.hint), ...t.words.flatMap(split)];
    let score = 0;
    for (const token of tokens) {
      const s = scoreWord(token, label, other);
      if (!s) return;
      score += s;
    }
    scored.push({ t, score, i });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, max).map((x) => x.t);
}
