"""PDF output: HTML we build ourselves, rendered by WeasyPrint.

- Thai text in IBM Plex Sans Thai, bundled in `app/fonts` (SIL OFL), so the PDF looks the same on any server.
- Every value goes through `html.escape`; nothing a user typed is ever markup.
- The renderer may load the bundled fonts and nothing else: no network, no other files (`FontsOnly`).
- WeasyPrint needs pango (`brew install pango` on the Mac); it is imported only when a PDF is made.
"""

from __future__ import annotations

import html
from datetime import date, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any
from urllib.parse import unquote, urlparse
from zoneinfo import ZoneInfo

from app.config import get_settings

if TYPE_CHECKING:
    from app.services.reports import Report

TZ = ZoneInfo(get_settings().timezone)  # local time of the company (TIMEZONE in .env)
FONTS = (Path(__file__).resolve().parent.parent / "fonts").resolve()
_FILES = {
    (script, weight): FONTS / f"ibm-plex-sans-thai-{script}-{weight}-normal.woff"
    for script in ("thai", "latin")
    for weight in (400, 700)
}
FONT_URLS = [p.as_uri() for p in _FILES.values()]
_ALLOWED: dict[Path, str] = {}  # other files a form may load (its logo, the fonts of the paper form)


def allow_file(path: Path, mime: str) -> str:
    """Let the renderer load exactly this file; returns its URL."""
    p = path.resolve()
    _ALLOWED[p] = mime
    return p.as_uri()


# Latin and Thai are separate families (one unicode-ranged family mixed up the glyphs of the two 400 faces);
# `FAMILY` lists Latin first, and pango falls back to Thai for Thai characters.
FONT_CSS = "\n".join(
    f"@font-face {{ font-family: 'Plex {s.title()}'; font-weight: {w};"
    f" src: url('{p.as_uri()}') format('woff') }}"
    for (s, w), p in _FILES.items()
)
FAMILY = "'Plex Latin', 'Plex Thai', sans-serif"


def fetch(url: str) -> Any:
    """Load a bundled font or a file allowed by name; refuse anything else (never trust a URL in the HTML)."""
    from weasyprint.urls import URLFetcherResponse

    if not url.startswith("file://"):
        raise ValueError(f"not allowed in a PDF: {url}")
    path = Path(unquote(urlparse(url).path)).resolve()  # the project folder may have spaces (%20)
    if path in _ALLOWED:
        return URLFetcherResponse(url, path.read_bytes(), {"Content-Type": _ALLOWED[path]}, 200)
    if path.parent != FONTS or path.suffix != ".woff":
        raise ValueError(f"not allowed in a PDF: {url}")
    return URLFetcherResponse(url, path.read_bytes(), {"Content-Type": "font/woff"}, 200)


def _fetcher() -> Any:
    from weasyprint.urls import URLFetcher

    class FontsOnly(URLFetcher):  # type: ignore[misc]
        def fetch(self, url: str, headers: Any = None) -> Any:
            return fetch(url)

    return FontsOnly(fail_on_errors=False)


def thai_date(d: date | datetime | None, with_time: bool = False) -> str:
    """31/01/2569 (Buddhist era), Bangkok time for a moment."""
    if d is None:
        return ""
    if isinstance(d, datetime):
        local = d.astimezone(TZ) if d.tzinfo else d
        s = f"{local:%d/%m/}{local.year + 543}"
        return f"{s} {local:%H:%M}" if with_time or (local.hour, local.minute) != (0, 0) else s
    return f"{d:%d/%m/}{d.year + 543}"


def _cell(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, datetime | date):
        return thai_date(v)
    if isinstance(v, bool):
        return "ใช่" if v else "ไม่"
    if isinstance(v, float):
        return f"{v:,.2f}"
    if isinstance(v, int):
        return f"{v:,}"
    return html.escape(str(v))


BASE_CSS = """
@page { size: A4 %(orient)s; margin: 14mm 12mm 16mm;
  @bottom-left { content: "%(company)s"; font: 8pt %(family)s; color: #64748b }
  @bottom-right { content: "หน้า " counter(page) " / " counter(pages); font: 8pt %(family)s;
    color: #64748b } }
html { font-family: %(family)s; font-size: 9pt; color: #0f172a }
h1 { font-size: 16pt; margin: 0 0 2pt }
.meta { margin: 0; color: #334155 } .co { color: #0a5598; margin: 0 0 2pt }
table { width: 100%%; border-collapse: collapse; margin-top: 8pt }
thead { display: table-header-group }
th { background: #e8eef5; text-align: left; font-weight: 700; padding: 3pt 4pt;
  border-bottom: 1pt solid #94a3b8 }
td { padding: 2.5pt 4pt; border-bottom: 0.5pt solid #e2e8f0; vertical-align: top }
tr { page-break-inside: avoid }
td.n, th.n { text-align: right; color: #64748b; width: 1%%; white-space: nowrap }
"""


def report_html(rep: Report, issuer: str, at: datetime) -> str:
    """The report as a printable page: the same header block as the Excel file, then the table."""
    orient = "landscape" if len(rep.head) > 6 else "portrait"
    css = BASE_CSS % {"orient": orient, "company": get_settings().company_name, "family": FAMILY}
    filters = " · ".join(rep.filters) if rep.filters else "ทั้งหมด"
    head = "".join(f"<th>{html.escape(h)}</th>" for h in rep.head)
    body = "".join(
        f'<tr><td class="n">{i}</td>' + "".join(f"<td>{_cell(v)}</td>" for v in row) + "</tr>"
        for i, row in enumerate(rep.rows, 1)
    )
    return (
        '<!doctype html><html lang="th"><head><meta charset="utf-8">'
        f"<style>{FONT_CSS}{css}</style></head><body>"
        f"<h1>{html.escape(rep.title)}</h1>"
        f'<p class="co">{html.escape(get_settings().company_name)}</p>'
        f'<p class="meta">ตัวกรอง: {html.escape(filters)}</p>'
        f'<p class="meta">ผู้ออก: {html.escape(issuer)} · วันเวลา: {thai_date(at, with_time=True)}'
        f" · {len(rep.rows):,} แถว</p>"
        f'<table><thead><tr><th class="n">#</th>{head}</tr></thead><tbody>{body}</tbody></table>'
        "</body></html>"
    )


def html_to_pdf(page: str) -> bytes:
    from weasyprint import HTML

    data: bytes = HTML(string=page, url_fetcher=_fetcher()).write_pdf()
    return data


def render(rep: Report, issuer: str, at: datetime) -> bytes:
    return html_to_pdf(report_html(rep, issuer, at))
