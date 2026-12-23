"""The role → permission table must match this one cell for cell (change both on purpose)."""

import pytest

from app.auth.permissions import PERMISSIONS, ROLES, has_perm, perms_for

# SPEC §16.4, columns: admin, it_system, it_support, it_operator
SPEC = {
    "view": "✓✓✓✓",
    "comment.write": "✓✓✓✓",
    "alert.ack": "✓✓✓✓",
    "report.export": "✓✓✓✓",
    "asset.edit": "✓✓✓-",
    "placement.move": "✓✓✓-",
    "floorplan.edit": "✓✓--",
    "monitoring.config": "✓✓--",
    "revision.revert": "✓✓--",
    "audit.view": "✓✓--",
    "data.import": "✓✓--",  # SPEC §16.20
    "asset.restore": "✓---",
    "floor.manage": "✓---",
    "department.manage": "✓✓--",
    "comment.moderate": "✓---",
    "user.manage": "✓---",
    "db.admin": "✓---",
    "notify.manage": "✓---",
    "site.manage": "✓✓--",
    "site.transfer": "✓✓✓-",
    "site.reopen": "✓---",
}


def test_roles_are_ranked_highest_first() -> None:
    assert ROLES == ("admin", "it_system", "it_support", "it_operator")


def test_table_matches_the_spec() -> None:
    assert set(PERMISSIONS) == set(SPEC)
    for perm, cells in SPEC.items():
        for role, cell in zip(ROLES, cells, strict=True):
            assert has_perm(role, perm) is (cell == "✓"), f"{role} / {perm}"


def test_higher_roles_have_everything_lower_ones_have() -> None:
    for hi, lo in zip(ROLES, ROLES[1:], strict=False):
        assert set(perms_for(lo)) <= set(perms_for(hi))


@pytest.mark.parametrize("role", ["editor", "viewer", "", "root"])
def test_unknown_roles_get_nothing(role: str) -> None:
    assert perms_for(role) == []
    assert not has_perm(role, "view")


def test_unknown_permission_is_a_programming_error() -> None:
    with pytest.raises(KeyError):
        has_perm("admin", "asset.eat")
