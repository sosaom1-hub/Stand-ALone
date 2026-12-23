from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog

# Keys that must never be written to the audit trail.
_SECRET_KEYS = {"password", "password_hash", "new_password", "current_password", "token", "csrf_token"}
# Personal data kept encrypted: the trail says it changed, not what it is, at any depth.
PII_KEYS = {
    "email",
    "phone",
    "contact_phone",
    "contact_email",
    "reporter_code",
    "supervisor",
    "mobile",
    "mobile_company",
    "number",
    "puk",
}


def scrub(v: Any) -> Any:
    if isinstance(v, dict):
        return {
            k: ("[redacted]" if k in PII_KEYS and x not in (None, "") else scrub(x)) for k, x in v.items()
        }
    if isinstance(v, list):
        return [scrub(x) for x in v]
    return v


def audit(
    db: Session,
    action: str,
    table: str,
    row_id: object = None,
    user_id: object = None,
    diff: dict[str, Any] | None = None,
    ip: str | None = None,
) -> None:
    clean = scrub({k: v for k, v in (diff or {}).items() if k not in _SECRET_KEYS}) or None
    db.add(
        AuditLog(
            action=action,
            table_name=table,
            row_id=None if row_id is None else str(row_id),
            user_id=user_id,
            diff=clean,
            ip=ip,
        )
    )


def changed(before: dict[str, Any], after: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """`before`/`after` narrowed to the fields that differ."""
    keys = [k for k in after if before.get(k) != after[k]]
    return {"before": {k: before.get(k) for k in keys}, "after": {k: after[k] for k in keys}}
