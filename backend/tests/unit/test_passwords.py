from app.auth.passwords import hash_password, password_problem, verify_password


def test_hash_is_argon2id_and_verifies() -> None:
    h = hash_password("Correct-Horse-42!")
    assert h.startswith("$argon2id$")
    assert verify_password(h, "Correct-Horse-42!")
    assert not verify_password(h, "wrong")
    assert not verify_password("not-a-hash", "x")


def test_password_policy() -> None:
    assert password_problem("short1!", "somchai") is not None
    assert password_problem("somchai-is-long-1", "somchai") is not None  # contains username
    assert password_problem("Another-Strong-99", "somchai") is None
