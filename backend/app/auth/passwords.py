from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

_ph = PasswordHasher()  # Argon2id with library defaults (RFC 9106 low-memory profile)

MIN_LENGTH = 12
# Verified against when the user doesn't exist, so response time doesn't reveal valid usernames.
DUMMY_HASH = _ph.hash("timing-equaliser-not-a-real-password")


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _ph.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _ph.check_needs_rehash(password_hash)


def password_problem(password: str, username: str) -> str | None:
    """Return a Thai reason the password is unacceptable, or None if it's fine."""
    if len(password) < MIN_LENGTH:
        return f"รหัสผ่านต้องยาวอย่างน้อย {MIN_LENGTH} ตัวอักษร"
    if username and username.lower() in password.lower():
        return "รหัสผ่านต้องไม่มีชื่อผู้ใช้อยู่ในนั้น"
    return None
