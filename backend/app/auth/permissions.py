"""Who may do what. The only place roles are mapped to permissions.

The API checks permissions (`require_perm("asset.edit")`), never role names. The frontend gets the list
from `/auth/me` to hide buttons, which is a convenience only — the API is the guard.
"""

ROLES = ("admin", "it_system", "it_support", "it_operator")  # highest first
ROLE_LABEL_TH = {
    "admin": "Admin",
    "it_system": "IT System",
    "it_support": "IT Support",
    "it_operator": "IT Operator",
}

_ALL = frozenset(ROLES)
_SUPPORT_UP = frozenset({"admin", "it_system", "it_support"})
_SYSTEM_UP = frozenset({"admin", "it_system"})
_ADMIN = frozenset({"admin"})

PERMISSIONS: dict[str, frozenset[str]] = {
    "view": _ALL,  # every page, plan, table, dashboard
    "comment.write": _ALL,  # write comments; edit/delete own
    "alert.ack": _ALL,  # acknowledge / close alerts
    "report.export": _ALL,
    "asset.edit": _SUPPORT_UP,  # add/edit/soft-delete assets, inline edit, is_asset flag
    "placement.move": _SUPPORT_UP,  # place/move devices (floor, rack, desk)
    "floorplan.edit": _SYSTEM_UP,  # rooms, walls, desks, decor, plan images
    "monitoring.config": _SYSTEM_UP,  # checks, maintenance windows
    "revision.revert": _SYSTEM_UP,  # undo a change from history (rollback)
    "audit.view": _SYSTEM_UP,  # the audit log of every module
    "data.import": _SYSTEM_UP,  # import the asset register from Excel
    "asset.restore": _ADMIN,  # bring back deleted assets
    "floor.manage": _ADMIN,  # add/edit/delete buildings and floors
    "department.manage": _SYSTEM_UP,  # departments that devices belong to
    "comment.moderate": _ADMIN,  # delete other people's comments
    "user.manage": _ADMIN,  # accounts, roles, password resets
    "db.admin": _ADMIN,  # backup, DB check, restore
    "notify.manage": _ADMIN,  # alerts by email: sender, recipients, test mail (Phase 8)
    "site.manage": _SYSTEM_UP,  # add / edit / close sites
    "site.transfer": _SUPPORT_UP,  # move devices to another site (ST.4)
    "site.reopen": _ADMIN,  # open a closed site again
}


def has_perm(role: str, perm: str) -> bool:
    """Raises KeyError for an unknown permission — a typo must fail loudly, not deny quietly."""
    return role in PERMISSIONS[perm]


def perms_for(role: str) -> list[str]:
    return sorted(p for p, roles in PERMISSIONS.items() if role in roles)
