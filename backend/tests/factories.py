from sqlalchemy.orm import Session

from app.auth.passwords import hash_password
from app.models import User

PASSWORD = "Correct-Horse-42!"


def make_user(
    db: Session,
    username: str = "somchai",
    role: str = "it_system",
    password: str = PASSWORD,
    **kw: object,
) -> User:
    u = User(
        username=username,
        display_name=username.title(),
        role=role,
        password_hash=hash_password(password),
        **kw,
    )
    db.add(u)
    db.commit()
    db.refresh(u)
    return u
