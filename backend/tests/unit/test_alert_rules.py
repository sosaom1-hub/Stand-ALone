"""Which alerts a status opens or closes (SPEC §4.4). Pure."""

import pytest

from app.monitor.alerting import plan


@pytest.mark.parametrize(
    ("status", "open_now", "opens", "resolves"),
    [
        ("down", set(), "down", set()),
        ("down", {"down"}, None, set()),  # dedup: already open
        ("down", {"warn"}, "down", {"warn"}),  # got worse
        ("warn", set(), "warn", set()),
        ("warn", {"down"}, "warn", {"down"}),  # answering again, but slowly
        ("ok", {"down", "warn"}, None, {"down", "warn"}),  # back to normal: close by itself
        ("unwatched", {"down"}, None, {"down"}),  # monitoring switched off for it
        ("nodata", {"down"}, None, set()),  # checker stopped: don't guess
        ("maintenance", set(), None, set()),  # planned: never alert
        ("maintenance", {"down"}, None, set()),
    ],
)
def test_plan(status: str, open_now: set[str], opens: str | None, resolves: set[str]) -> None:
    assert plan(status, open_now) == (opens, resolves)
