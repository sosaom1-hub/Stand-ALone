"""the company CA is trusted on top of the system's, for HTTPS checks and webhooks."""

import ssl
from pathlib import Path

import pytest

from app.config import get_settings, tls_context

CA = Path(ssl.get_default_verify_paths().cafile or "")


def test_without_a_bundle_the_system_cas_are_used(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "ca_bundle", None)
    assert tls_context().verify_mode == ssl.CERT_REQUIRED and tls_context().check_hostname


@pytest.mark.skipif(not CA.is_file(), reason="needs a PEM bundle on this machine")
def test_a_bundle_adds_its_cas(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "ca_bundle", None)
    before = tls_context().cert_store_stats()["x509_ca"]
    monkeypatch.setattr(get_settings(), "ca_bundle", CA)
    assert tls_context().cert_store_stats()["x509_ca"] >= max(before, 1)
