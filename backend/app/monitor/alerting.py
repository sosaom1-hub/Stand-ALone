"""Which alerts a new status opens or closes. Pure: no database, no clock.

- down → open a 'down' alert (once: an open one with the same key is not repeated); a 'warn' one ends
- warn → open a 'warn' alert; a 'down' one ends (it answers again, only slowly)
- ok, or no enabled check any more ("unwatched") → everything open for the asset closes by itself
- nodata (the checker stopped) and maintenance (planned) change nothing
"""

KINDS = ("down", "warn")


def plan(status: str, open_kinds: set[str]) -> tuple[str | None, set[str]]:
    """(kind to open or None, kinds to close) for an asset whose open alerts are `open_kinds`."""
    if status in KINDS:
        other = {k for k in KINDS if k != status}
        return (None if status in open_kinds else status), open_kinds & other
    if status in ("ok", "unwatched"):
        return None, open_kinds & set(KINDS)
    return None, set()
