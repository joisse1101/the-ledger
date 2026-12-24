import json

import pytest
from fastapi.testclient import TestClient

from app import main as app_main
from app.core import instance
from app.routers import meta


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


_SKILL = "---\nname: handover\n---\n<!-- ledger-skill: handover -->\n\nWrite the handover.\n"


def _write_skill(root, text):
    skill = root / "claude-home" / "skills" / "handover" / "SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_bytes(text)


@pytest.mark.parametrize("content, installed", [
    (_SKILL.encode("utf-8"), True),
    (_SKILL.replace("\n", "\r\n").encode("utf-8"), True),
    (b"---\nname: handover\n---\nMy own handover.\n", False),
    (b"Mentions <!-- ledger-skill: handover --> in a sentence.\n", False),
    (b"\xff\xfe", False),
    (None, False),
])
def test_meta_says_whether_the_ledgers_handover_command_is_installed(client, isolated_db, content, installed):
    if content is not None:
        _write_skill(isolated_db, content)

    assert client.get("/api/meta").json()["handover_command_installed"] is installed


def test_meta_tells_another_device_nothing_about_the_command(isolated_db, monkeypatch):
    _write_skill(isolated_db, _SKILL.encode("utf-8"))
    monkeypatch.setattr(meta, "is_local", lambda request: False)
    local = TestClient(app_main.app, base_url="http://localhost", client=("127.0.0.1", 50000))

    assert local.get("/api/meta").json()["handover_command_installed"] is False
