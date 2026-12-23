# Security

## Reporting a vulnerability

Please report security problems privately through GitHub: **Security → Report a vulnerability** on this
repository. Don't open a public issue. You'll get an answer within a few days.

## Running it safely

- Put it behind HTTPS (a reverse proxy such as Caddy or nginx) and set `COOKIE_SECURE=true`.
- Use a long random `SECRET_KEY` (`openssl rand -hex 32`) and a strong database password.
- Set `APP_ENV=production`: the app then refuses to start with unsafe settings and lists what to fix.
- Turn on 2FA (Microsoft Authenticator or any TOTP app) for every account, Admin first.
- Keep backups off the server (the monitor makes one every night into `BACKUP_DIR`).
- Personal data (phone numbers, e-mails, 2FA secrets) is encrypted at rest; keep the key file safe.
