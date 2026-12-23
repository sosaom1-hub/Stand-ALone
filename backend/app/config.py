import ssl
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    database_url: str
    # Branding: what another company changes to make the app its own (title, PDF / Excel headers)
    app_name: str = "Stand-ALone IT Ops"
    company_name: str = "My Company · IT"
    timezone: str = "Asia/Bangkok"  # reports, nightly backup time, dates in exports
    test_database_url: str | None = None
    secret_key: str
    app_env: str = "development"  # "production" turns on the checks of
    # Numbered data keys: {"active": n, "keys": {"n": base64 of 32 bytes}}.
    # No file: SECRET_KEY as before (dev); production requires one.
    keys_file: Path = Path(__file__).resolve().parent.parent / "var" / "keys.json"
    # Secure cookies need HTTPS. Keep true everywhere except plain-http localhost dev and tests.
    cookie_secure: bool = True
    # Uploaded files (plan images, attachments). Outside the web root; served only through the API.
    body_max_bytes: int = 1024 * 1024  # q-body-cap: any API body; the raw uploads keep their own cap
    upload_dir: Path = Path(__file__).resolve().parent.parent / "var" / "uploads"
    # Register files uploaded for import. Company data: backend/var/ is git-ignored.
    import_dir: Path = Path(__file__).resolve().parent.parent / "var" / "imports"
    # the latest diagnostics file per PC (git-ignored like the rest of backend/var/)
    # pg_dump backups + manifests: nightly, "Backup ตอนนี้", before an import or a restore.
    # Outside the repo. Nightly runs remove unstarred files older than 30 days.
    backup_dir: Path = Path.home() / "itops-backups"
    # The monitor verifies the newest backup every Sunday from 03:00 Bangkok time. False: never.
    weekly_verify_enabled: bool = True
    # The address people open the site at (e.g. https://itops.example.com), printed in QR labels.
    # Empty: the address the label was printed from.
    public_url: str = ""
    # Alerts by email (Phase 8). The mail server account sends; Admin picks the From address on the page —
    # that account must be allowed to send as it ("Send As" in Microsoft 365). Empty host: nothing is sent.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_starttls: bool = True
    alert_mailbox: str = ""  # alerts are sent from and to this until Admin changes it on the alerts page
    # 2FA for every account: off until Admin has set up their own; then every account must
    mfa_required: bool = False
    # §53.5: when set, va-* accounts sign in only from these addresses / networks
    # (e.g. "198.51.100.7, 192.0.2.0/24")
    va_allow_ips: str = ""
    # (B): sign in with the company's Microsoft account (Entra ID OIDC). Off until the user says so;
    # tenant / client id / secret / redirect URI from the app registration, in .env only (never committed)
    oidc_enabled: bool = False
    oidc_tenant_id: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    oidc_redirect_uri: str = ""  # e.g. https://itops.example.com/api/v1/auth/oidc/callback
    # false when a reverse proxy serves the built frontend and this process answers /api only
    serve_frontend: bool = True
    # The company's internal CA (PEM), trusted on top of the system's CAs
    ca_bundle: Path | None = None


def tls_context() -> ssl.SSLContext:
    """Certificates checked against the system's CAs plus CA_BUNDLE."""
    ctx = ssl.create_default_context()
    if (bundle := get_settings().ca_bundle) is not None:
        ctx.load_verify_locations(cafile=bundle)
    return ctx


@lru_cache
def get_settings() -> Settings:
    return Settings()  # values come from env / .env
