"""SPEC §29 (SK.2): init → rewrap → rotate → retire, on real rows; values stay readable throughout."""

from pathlib import Path

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import crypto
from app.config import get_settings
from app.dbops import keys
from app.models import NotifySettings, Revision, User
from tests.factories import make_user

MFA, TEAMS = "itops-mfa-v1", "itops-teams-v1"


@pytest.fixture
def keyfile(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    p = tmp_path / "keys.json"
    monkeypatch.setattr(get_settings(), "keys_file", p)
    monkeypatch.setattr(get_settings(), "app_env", "development")
    for d in ("upload_dir", "backup_dir", "import_dir"):  # only this test's files
        monkeypatch.setattr(get_settings(), d, tmp_path / d)
    return p


def test_values_move_to_the_active_key_and_old_keys_retire(db: Session, keyfile: Path) -> None:
    u = make_user(db, mfa_secret_enc=crypto.encrypt("JBSWY3DPEHPK3PXP", MFA))  # before any key file
    db.add(NotifySettings(id=1, teams_url_enc=crypto.encrypt("https://x.webhook.office.com/a", TEAMS)))
    db.commit()
    revs = db.scalar(select(func.count()).select_from(Revision))
    assert keys.status(db) == {None: 2}

    with pytest.raises(keys.KeyCommandError):
        keys.rewrap(db)  # no key file yet
    keys.init()
    with pytest.raises(keys.KeyCommandError):
        keys.init()  # never overwrites
    assert keyfile.stat().st_mode & 0o777 == 0o600
    assert keys.rewrap(db) == 2
    assert keys.status(db) == {1: 2}
    assert keys.rewrap(db) == 0  # nothing left: a second run does nothing

    new, n = keys.rotate(db)
    assert (new, n) == (2, 2) and keys.status(db) == {2: 2}
    db.expire_all()
    assert crypto.decrypt(db.get(User, u.id).mfa_secret_enc or b"", MFA) == "JBSWY3DPEHPK3PXP"
    assert crypto.decrypt(db.get(NotifySettings, 1).teams_url_enc or b"", TEAMS).endswith("/a")
    assert db.scalar(select(func.count()).select_from(Revision)) == revs  # a key change is not an edit

    with pytest.raises(keys.KeyCommandError, match="active"):
        keys.retire(db, 2)
    keys.retire(db, 1)
    assert sorted(crypto.keyring()[1]) == [2]  # type: ignore[index]
    with pytest.raises(keys.KeyCommandError):
        keys.retire(db, 1)


def test_a_key_still_in_use_is_not_retired(db: Session, keyfile: Path) -> None:
    keys.init()
    make_user(db, mfa_secret_enc=crypto.encrypt("S1", MFA))  # on key 1
    ring = crypto.keyring()
    assert ring is not None
    keys._write(keyfile, 2, {**ring[1], 2: b"k" * 32})  # a new active key, no rewrap yet
    with pytest.raises(keys.KeyCommandError, match="rewrap"):
        keys.retire(db, 1)


def test_files_follow_the_key_and_the_escrow_text_restores_them(
    db: Session, keyfile: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import io

    from app import filecrypt

    up = tmp_path / "upload_dir"
    (up / "ma").mkdir(parents=True)
    keys.init()
    enc, plain = up / "ma" / "scan.pdf", up / "ma" / "old.pdf"
    with enc.open("wb") as f:
        filecrypt.encrypt_stream(io.BytesIO(b"%PDF signed"), f)
    plain.write_bytes(b"%PDF before encryption")
    assert keys.file_status() == {1: 1, None: 1}

    keys.rotate(db)
    assert keys.file_status() == {2: 1, None: 1}
    with pytest.raises(keys.KeyCommandError):
        keys.retire(db, 3)
    keys.retire(db, 1)

    escrow = keys.export_escrow(db, by="it")
    keyfile.unlink()  # the server is gone; the paper copy is all there is
    keyfile.write_text(escrow)
    assert b"".join(filecrypt.decrypt_iter(enc.open("rb"))) == b"%PDF signed"


def test_files_from_before_the_key_file_are_encrypted_in_place(
    db: Session, keyfile: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """SPEC §31.2 (AR.3): uploads and a backup dump turn encrypted; the dump's manifest follows."""
    import json

    from app import storage

    up, bk = tmp_path / "upload_dir", tmp_path / "backup_dir"
    up.mkdir()
    bk.mkdir()
    (up / "scan.pdf").write_bytes(b"%PDF old scan" * 10_000)
    (bk / "manual-20261121-010203-abcdef.dump").write_bytes(b"PGDMP old dump")
    (bk / "manual-20261121-010203-abcdef.json").write_text(
        json.dumps(
            {
                "id": "manual-20261121-010203-abcdef",
                "file": "manual-20261121-010203-abcdef.dump",
                "kind": "manual",
                "created_at": "2026-11-21T01:02:03+00:00",
                "size": 14,
                "sha256": "x",
                "alembic_revision": None,
            }
        )
    )
    with pytest.raises(keys.KeyCommandError):
        keys.encrypt_files(db)
    keys.init()
    assert keys.encrypt_files(db) == 2 and keys.encrypt_files(db) == 0
    assert keys.file_status() == {1: 2}
    assert storage.read(up / "scan.pdf") == b"%PDF old scan" * 10_000
    from app.dbops import backups

    b = backups.listing()[0]
    assert b.encrypted and b.sha256 == backups.sha256_of(bk / b.file)
    assert b"".join(backups.open_dump(b)) == b"PGDMP old dump"


def test_encrypted_text_columns_follow_the_key_too(db: Session, keyfile: Path) -> None:
    """SPEC §31.3: an email sealed before the key file and after it both move to the new key."""
    from sqlalchemy import Text, type_coerce

    old = make_user(db, username="old", email="old@example.com")  # SECRET_KEY format
    keys.init()
    new = make_user(db, username="new", email="new@example.com")  # key 1
    assert keys.status(db) == {None: 1, 1: 1}
    keys.rotate(db)
    assert keys.status(db) == {2: 2}
    db.expire_all()
    assert (db.get(User, old.id).email, db.get(User, new.id).email) == (
        "old@example.com",
        "new@example.com",
    )  # type: ignore[union-attr]
    raw = db.scalar(select(type_coerce(User.email, Text)).where(User.id == new.id))
    assert raw is not None and raw.startswith("enc:") and "example" not in raw


def test_every_sealed_text_column_is_rewrapped() -> None:
    """A sealed column missing from TEXT_COLUMNS stays on the old key, and `retire` would strand it."""
    import app.models  # noqa: F401  every table on the metadata
    from app.db import Base
    from app.models.encrypted import EncryptedText

    sealed = {
        (t.name, c.name)
        for t in Base.metadata.tables.values()
        for c in t.columns
        if isinstance(c.type, EncryptedText)
    }
    listed = {(m.__table__.name, attr) for m, attr in keys.TEXT_COLUMNS}
    assert sealed - listed == set()
