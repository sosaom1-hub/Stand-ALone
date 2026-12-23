"""Baseline: the whole schema and its starting rows (asset types, alert settings, the head-office site).

The schema lives next to this file as plain SQL (pg_dump --schema-only), so it is easy to read and diff.
New changes go in new migrations after this one.

Revision ID: 0001
Revises:
"""

from pathlib import Path

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

SQL = Path(__file__).with_name("0001_baseline.sql")
TABLES = ['alerts', 'asset_comments', 'asset_events', 'asset_placements', 'asset_status', 'asset_types', 'assets', 'attachments', 'audit_log', 'buildings', 'check_results', 'check_rollups_hourly', 'departments', 'fixtures', 'floor_plan_images', 'floors', 'import_jobs', 'maintenance_windows', 'mfa_backup_codes', 'mfa_challenges', 'monitor_checks', 'monitor_heartbeat', 'network_links', 'notify_outbox', 'notify_settings', 'racks', 'revisions', 'rooms', 'sessions', 'site_transfer_counters', 'site_transfer_items', 'site_transfers', 'sites', 'trusted_devices', 'users']


def upgrade() -> None:
    op.get_bind().exec_driver_sql(SQL.read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS " + ", ".join(TABLES) + " CASCADE")
    op.execute("DROP FUNCTION IF EXISTS public.revisions_append_only()")
