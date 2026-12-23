"""QR labels (Task 17): an A4 sheet of 21 stickers (3 × 7 at 63.5 × 38.1 mm, the common sheet).

Each label has a QR of the device's phone address `<site>/a/<asset code>` (its id when it has no code), its
name, code and type. Scanning it on a phone opens the device page (frontend `/a/…`,
API `GET /assets/lookup/{key}`).
Built as escaped HTML and rendered by the PDF service (bundled Thai font, no outside loads).
"""

import html
from collections.abc import Sequence
from urllib.parse import quote

import segno

from app.config import get_settings
from app.models import Asset
from app.services import pdf

MAX_LABELS = 210  # ten sheets

CSS = """
@page { size: A4; margin: 15.1mm 7.2mm 0 }
html { font-family: %(family)s; font-size: 8.5pt; color: #0f172a }
.sheet { display: grid; grid-template-columns: repeat(3, 63.5mm); grid-auto-rows: 38.1mm; column-gap: 2.5mm }
.label { box-sizing: border-box; padding: 2.5mm; display: flex; gap: 2mm; align-items: center;
  overflow: hidden; break-inside: avoid; border: 0.2pt dashed #cbd5e1 }
.label svg { width: 28mm; height: 28mm; flex: none }
.label svg path { stroke: #000 }
.tx { min-width: 0; display: flex; flex-direction: column; gap: 0.8mm }
.nm { font-weight: 700; font-size: 9pt; line-height: 1.2; max-height: 3.6em; overflow: hidden }
.cd { font-size: 8pt; letter-spacing: 0.02em }
.ty { color: #475569; font-size: 7.5pt }
.co { color: #64748b; font-size: 6.5pt }
"""


def phone_url(base: str, a: Asset) -> str:
    return f"{base.rstrip('/')}/a/{quote(a.asset_code or str(a.id), safe='')}"


def _qr(url: str) -> str:
    # an SVG of plain paths with a viewBox (scales to the label); medium error correction survives scuffs
    svg: str = segno.make(url, error="m").svg_inline(scale=1, border=2, omitsize=True)
    return svg


def sheet_html(assets: Sequence[Asset], types: dict[str, str], base: str) -> str:
    cells = "".join(
        '<div class="label">'
        f"{_qr(phone_url(base, a))}"
        '<div class="tx">'
        f'<div class="nm">{html.escape(a.name)}</div>'
        f'<div class="cd">{html.escape(a.asset_code or "ยังไม่มีรหัสทรัพย์สิน")}</div>'
        f'<div class="ty">{html.escape(types.get(a.type_code, a.type_code))}</div>'
        f'<div class="co">{html.escape(get_settings().company_name)} — สแกนเพื่อดูข้อมูล</div>'
        "</div></div>"
        for a in assets
    )
    css = CSS % {"family": pdf.FAMILY}
    return (
        '<!doctype html><html lang="th"><head><meta charset="utf-8">'
        f"<style>{pdf.FONT_CSS}{css}</style></head><body>"
        f'<div class="sheet">{cells}</div></body></html>'
    )


def render(assets: Sequence[Asset], types: dict[str, str], base: str) -> bytes:
    return pdf.html_to_pdf(sheet_html(assets, types, base))
