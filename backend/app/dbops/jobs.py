"""Long database jobs (verify, restore — ข) run in their own process; the page follows them here.

A job is a JSON file in `<backup folder>/jobs/` — no table, so a job can report even while the database it
works on is being swapped. The process writes each step as it goes; `GET /admin/jobs/{id}` reads the file.
Ids are `<kind>-YYYYmmdd-HHMMSS-<6 hex>`; anything else is "not found", so an id never leaves the folder.
"""

import json
import re
import secrets
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.dbops import backups

KINDS = ("verify", "restore")
ID_RE = re.compile(r"^(verify|restore)-\d{8}-\d{6}-[0-9a-f]{6}$")


class NotFound(Exception):
    pass


@dataclass
class Step:
    key: str
    label: str
    status: str  # running | ok | warn | fail
    detail: str = ""
    at: str = ""


@dataclass
class Job:
    id: str
    kind: str
    backup_id: str
    state: str  # queued | running | ok | failed
    created_at: str
    by: str | None = None
    steps: list[Step] = field(default_factory=list)
    finished_at: str | None = None
    message: str = ""

    def step(self, key: str, label: str) -> Step:
        s = Step(key, label, "running", at=_now())
        self.steps.append(s)
        self.state = "running"
        save(self)
        return s

    def done(self, s: Step, status: str = "ok", detail: str = "") -> None:
        s.status, s.detail = status, detail
        save(self)

    def finish(self, ok: bool, message: str = "") -> "Job":
        self.state = "ok" if ok else "failed"
        self.finished_at = _now()
        self.message = message
        save(self)
        return self


def _now() -> str:
    return datetime.now(UTC).isoformat()


def folder() -> Path:
    d = backups.folder() / "jobs"
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    return d


def save(j: Job) -> None:
    path = folder() / f"{j.id}.json"
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(asdict(j), ensure_ascii=False, indent=2))
    tmp.chmod(0o600)
    tmp.replace(path)  # the page never reads half a file


def new(kind: str, backup_id: str, by: str | None = None) -> Job:
    if kind not in KINDS:
        raise ValueError(kind)
    now = datetime.now(UTC)
    j = Job(
        f"{kind}-{now:%Y%m%d-%H%M%S}-{secrets.token_hex(3)}", kind, backup_id, "queued", now.isoformat(), by
    )
    save(j)
    return j


def get(job_id: str) -> Job:
    if not ID_RE.match(job_id):
        raise NotFound(job_id)
    try:
        data: dict[str, Any] = json.loads((folder() / f"{job_id}.json").read_text())
        steps = [Step(**s) for s in data.pop("steps", [])]
        return Job(**data, steps=steps)
    except (OSError, ValueError, TypeError) as e:
        raise NotFound(job_id) from e
