"""APP_ENV=production refuses unsafe settings: the API and the monitor stop at start,
naming each one in Thai."""

import sys
from urllib.parse import parse_qs

from sqlalchemy.engine import make_url

from app import crypto
from app.config import Settings, get_settings

EXAMPLE_SECRETS = {"generate-with-openssl-rand-hex-32", "change-me", "CHANGE_ME"}
LOCAL = {None, "", "localhost", "127.0.0.1", "::1"}


def problems(s: Settings) -> list[str]:
    out: list[str] = []
    if not s.cookie_secure:
        out.append("COOKIE_SECURE=false: cookie ต้องส่งผ่าน HTTPS เท่านั้น ตั้งเป็น true")
    url = make_url(s.database_url)
    q = parse_qs(url.render_as_string(hide_password=True).partition("?")[2])
    if url.host not in LOCAL and (q.get("sslmode") != ["verify-full"] or "sslrootcert" not in q):
        out.append("DATABASE_URL ไปเครื่องอื่นแต่ไม่ได้บังคับ TLS: ใส่ ?sslmode=verify-full&sslrootcert=<ไฟล์ CA>")
    if len(s.secret_key) < 32 or s.secret_key in EXAMPLE_SECRETS:
        out.append("SECRET_KEY สั้นหรือเป็นค่าตัวอย่าง: สร้างใหม่ด้วย openssl rand -hex 32")
    try:
        if crypto.keyring(s) is None:
            out.append(f"ไม่มีไฟล์ key ({s.keys_file}): รัน python -m app.dbops keys init")
    except crypto.KeyFileError as e:
        out.append(str(e))
    if not s.public_url.startswith("https://"):
        out.append("PUBLIC_URL ต้องขึ้นต้นด้วย https://")
    if s.smtp_host and not s.smtp_starttls and s.smtp_port != 465:
        out.append("SMTP ไม่ได้เข้ารหัส: เปิด SMTP_STARTTLS=true (587) หรือใช้ port 465")
    return out


def require_production() -> None:
    """Exit with the list when APP_ENV=production and anything is unsafe; nothing in development."""
    s = get_settings()
    if s.app_env != "production":
        return
    found = problems(s)
    if found:
        sys.exit("ไม่เปิดระบบ (APP_ENV=production) เพราะ:\n- " + "\n- ".join(found))
