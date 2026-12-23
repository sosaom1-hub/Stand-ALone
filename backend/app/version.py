"""Which release is running.

`release.sh` writes backend/VERSION = {"version": tag, "git_sha": sha}; a working copy has none ("dev").
`release` is the tag the frontend was built with too (VITE_RELEASE): a page whose build differs
from the API it talks to shows "มีรุ่นใหม่ กดรีโหลด" - web01 and api01 are upgraded one after the other."""

import json
from functools import lru_cache
from pathlib import Path

VERSION_FILE = Path(__file__).resolve().parent.parent / "VERSION"


@lru_cache
def current() -> dict[str, str]:
    try:
        d = json.loads(VERSION_FILE.read_text())
        return {"version": str(d["version"]), "git_sha": str(d["git_sha"]), "release": str(d["version"])}
    except (OSError, ValueError, KeyError):
        return {"version": "dev", "git_sha": "", "release": "dev"}  # a working copy, not a release
