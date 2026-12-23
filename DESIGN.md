# DESIGN — Stand-ALone IT Ops

Read this and `.claude/skills/impeccable/reference/craft-floor.md` before changing any UI.
Tokens live in [frontend/src/styles/tokens.css](frontend/src/styles/tokens.css) — the only place values are defined.
Components live in [frontend/src/ui/kit/](frontend/src/ui/kit/).

## World
**Dark "control room"** (default) with a light theme of equal quality. The world contributes four things only:
**type, palette, density, and one signature move**. Layout, navigation and controls stay standard web controls.

- **Signature move:** status is light. A device's status shows as a glow on the device in 3D/2D and the *same*
  colour dot in every list, chip and drawer, so the eye learns one language. Nothing else glows.
- **Density:** comfortable-compact. 36 px controls (30 px small), 4 px spacing grid, lists that show ~10 rows on a laptop.

## Colour
| Role | Token | Use |
|---|---|---|
| Canvas / panel / raised / overlay | `--canvas` `--panel` `--raised` `--overlay` | page → sidebars/drawers → controls/cards → menus/dialogs |
| Lines | `--line` (dividers) · `--line-strong` (control borders on hover, ≥3:1) | 1 px only |
| Text | `--fg` · `--fg-muted` | both ≥ 4.5:1 on every surface |
| Accent (default blue #3EAEE3 / #0A5598 — change in tokens.css to your brand colour) | `--accent` `--accent-fg` `--accent-soft` | primary action, current selection, focus. **Never decoration.** |
| Status | `--ok` `--warn` `--down` `--nodata` `--maint` | state only; ≥ 4.5:1 as text on panel/raised |

Tested in `frontend/tests/tokens.test.ts` for both themes.
**Do not:** gradient text, coloured side-borders on cards, glass/blur as decoration, grey text on coloured fills,
full-saturation colour on inactive states, more than one accent.

## Brand
The company logo ([frontend/src/assets/logo.svg](frontend/src/assets/logo.svg), 320×169) sits in the header and on the login
page via `brand()`. The accent hue comes from it; the logo itself is never recoloured, stretched or placed on a busy background.

## Type
- **IBM Plex Sans Thai** (Thai + Latin, one family) for everything; **IBM Plex Mono** only for IP / MAC / serials / measurements.
  Self-hosted via `@fontsource` (the system runs on the LAN; no font CDN at runtime).
- Fixed rem scale ≈ 1.15: 12 · 13 · **14 body** · 16 · 18 · 22 · 28. Weights 400 / 500 / 600 / 700.
- Numbers in tables and meters use `tabular-nums`. Headings balance; prose ≤ 75ch.

## Icons
Lucide only, through `icon(name)` (createElementNS — never innerHTML), stroke 1.75, 16 px inline / 18–20 px in icon buttons.
No emoji or Unicode glyphs as icons in the UI chrome (user-typed data may contain anything).
Vendor logos (Simple Icons) identify the manufacturer next to its name — never as decoration.

## Shape, depth, motion
- Radii 6 / 10 / 14 px, pills for chips only. Shadows have offset + blur (`--shadow-1` controls, `--shadow-2` floating panels).
- Motion for state changes only (hover, open/close, selection, move). No page-load choreography.
  | Token | Value | For |
  |---|---|---|
  | `--dur-instant` | 90ms | hover, press |
  | `--dur-quick` | 160ms | menus, tooltips, tab switch, 3D highlight, LED colour |
  | `--dur-move` | 240ms | panels, drawer, table rows, 3D turn / settle |
  | `--dur-scene` | 450ms | camera flights, page → floor |
  | `--ease-out` | `cubic-bezier(.22,1,.36,1)` | things arriving |
  | `--ease-in-out` | `cubic-bezier(.65,0,.35,1)` | things moving or swapping |
- CSS animates `transform` and `opacity` only (a test checks every stylesheet). The 3D scene uses the same numbers
  from `scene/tween.ts`, on one clock, and draws a frame only while something moves.
- Reduced motion: every duration is 0 except `--dur-fade` (80 ms); the camera cuts instead of flying.
- Transitions take their timing from the tokens only (no literal ms; a test checks). Loops (spinner, shimmer) and the
  login story are the only literal timings.
- Exits are shorter than entrances (about 75%, `ease-in`). A context menu has no entrance, only an exit.
- Every press answers: `:active` scales to .97 over `--dur-instant` (icon buttons, segmented, chips, rail).
  Not data rows.
- No motion on keyboard navigation or on anything that happens often (typing in search, moving between rows).
- One thing moves at a time on a page; a stagger is ≤ 40 ms per item. Layout properties (width, height, …) never
  animate: the side rail switches width instantly.
- All of the above turns off under `prefers-reduced-motion` (the press scale included).

## Components (src/ui/kit)
`icon` · `button` (primary / secondary / ghost / danger, sm/md, loading) · `iconButton` (always labelled; toggle via aria-pressed)
· `segmented` (radio group, arrow keys) · `field` (label + hint + error wired with aria) · `emptyState` (teaches the next step)
· `skeleton` (loading, not spinners in content).
Every interactive element has hover, focus-visible, active, disabled and (where it saves) loading states.
Overlays use `position: fixed` / `<dialog>` so containers never clip them. Modals only when focus must be protected.
`floatingPanel` (`floating-panel.ts`) adds behaviour to a panel that keeps its own markup and default place: drag by the
header (≥ 48px stays on screen), "ย่อ" to a chip in the tray at the stage's bottom-left, resize from the bottom-right grip,
Alt+arrows move 16px, double-click the header to go back, Esc closes only the top panel. Layout is remembered in
`itops.panels.v1`; "จัดหน้าต่างใหม่" in the header forgets it. Used for the drawer (incl. the rack view), the arrange dock and
camera help. Panels stack from z-index 10 by last use; the tray (44), toast (45) and pages (46) stay above.
At ≤ 860px they are bottom sheets: no free dragging, no grip, and the reset button is hidden.
`createDataTable` (`data-table.ts`): sortable headers (aria-sort), checkbox selection, edit in place (double-click or
Enter/F2; Enter/Tab save, Esc cancels; read-only without `asset.edit`), a note row under a row for a 409 or an error,
a short accent wash on a new row, and a "คอลัมน์" popover to hide/reorder columns (remembered per table). One Tab stop;
arrows move between rows and editable cells. Used by "อุปกรณ์ทั้งหมด" (`/assets`), whose filters live in the URL.
Charts (`ui/kit/chart/`: `stacked.ts`, `donut.ts`, `hourly.ts`, `floor-thumb.ts`) are plain SVG coloured by status tokens.
Status segments always run ok · warn · maintenance · down · nodata · unmonitored: in the light theme down↔warn is only
ΔE 5.3 for deuteranopes (checked with the dataviz validator), so they are never adjacent, "down" also carries a hatch,
and every chart has a legend with counts, a per-mark tooltip, keyboard-pickable marks and an sr-only table. Bar labels
and values are HTML (never scaled SVG text). Charts animate in once (transform/opacity), not on each 30 s refresh.

## Layout (unchanged structure)
Header (brand · floor switcher · global actions) → sidebar tabs + lists → stage (3D/2D + floating toolbar) → right drawer for
details → bottom/left dock for edit tools. Phone: stage on top, sidebar below.
