import json

import pytest
from fastapi.testclient import TestClient

from app import main as app_main
from app.core import instance


@pytest.fixture
def client(isolated_db):
    """A client the security middleware treats as the browser on this machine."""
    return TestClient(
        app_main.app,
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
        headers={"X-Requested-With": "ledger"},
    )


def test_meta_reports_a_dev_copy_without_version_or_commit(client, tmp_path, monkeypatch):
    monkeypatch.setattr(instance, "REPO_ROOT", tmp_path)

    assert client.get("/api/meta").json()["instance"] == {"role": "dev", "version": None, "commit": None}


def test_meta_reports_a_stable_copy_with_its_manifest_version_and_commit(client, tmp_path, monkeypatch):
    (tmp_path / instance.MANIFEST_NAME).write_text(json.dumps({"version": "1.4.0", "commit": "abc1234"}), encoding="utf-8")
    monkeypatch.setattr(instance, "REPO_ROOT", tmp_path)

    assert client.get("/api/meta").json()["instance"] == {"role": "stable", "version": "1.4.0", "commit": "abc1234"}


def test_meta_reports_stable_with_null_version_when_the_manifest_is_unreadable(client, tmp_path, monkeypatch):
    (tmp_path / instance.MANIFEST_NAME).write_text("not json", encoding="utf-8")
    monkeypatch.setattr(instance, "REPO_ROOT", tmp_path)

    assert client.get("/api/meta").json()["instance"] == {"role": "stable", "version": None, "commit": None}


def test_meta_returns_exactly_its_top_level_keys(client):
    assert set(client.get("/api/meta").json()) == {"instance", "refreshed_at", "is_local", "remote_mode", "relay_hook_seen"}
