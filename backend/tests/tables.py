"""Tables emptied between tests (and by the e2e reset), children before parents."""

from app.models.site import HQ_INSERT

TABLES = [
    "network_links",
    "trusted_devices",
    "mfa_challenges",
    "mfa_backup_codes",
    "notify_outbox",
    "notify_settings",
    "maintenance_windows",
    "alerts",
    "check_rollups_hourly",
    "monitor_heartbeat",
    "asset_status",
    "check_results",
    "monitor_checks",
    "floor_plan_images",
    "attachments",
    "asset_placements",
    "racks",
    "fixtures",
    "rooms",
    "floors",
    "buildings",
    "import_jobs",
    "asset_comments",
    "asset_events",
    "assets",
    "departments",
    "sessions",
    "revisions",
    "audit_log",
    "site_transfer_items",
    "site_transfers",
    "site_transfer_counters",
    "sites",  # head office comes back right after (RESET)
    "users",
]

# empty everything, then put head office back: buildings and devices default to it
RESET = "TRUNCATE " + ", ".join(TABLES) + " CASCADE; " + HQ_INSERT
