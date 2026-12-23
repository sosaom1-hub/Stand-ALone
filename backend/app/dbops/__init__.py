"""Database operations for Admin: backups, the database check, later verify/restore.

Kept apart from the web code so the nightly job (`python -m app.dbops backup`) and, later, the restore
worker can run them as their own process.
"""
