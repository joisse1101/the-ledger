import json

import pytest

from app.core import data_dir, instance
from app.infra import file_drop
from app.repositories import settings_store
from app.repositories.db import paths

API_DIR = data_dir.API_DIR


@pytest.fixture
def stable_root(tmp_path):
    root = tmp_path / "copy"
    root.mkdir()
    (root / instance.MANIFEST_NAME).write_text(json.dumps({"version": "1.0.0"}), encoding="utf-8")
    return root


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ("LEDGER_DATA_DIR", "LEDGER_STABLE_HOME", "LEDGER_SETTINGS_PATH", "LEDGER_TRANSFER_DIR"):
        monkeypatch.delenv(name, raising=False)


def test_unset_dev_copy_uses_the_api_folder(tmp_path):
    assert data_dir.data_dir({}, tmp_path) == API_DIR
    assert data_dir.ledger_dir({}, tmp_path) == API_DIR / ".ledger"
    assert data_dir.history_dir({}, tmp_path) == API_DIR / ".history"


def test_the_setting_wins_over_the_role(tmp_path, stable_root):
    env = {"LEDGER_DATA_DIR": str(tmp_path / "d"), "LEDGER_STABLE_HOME": str(tmp_path / "home")}
    assert data_dir.data_dir(env, stable_root) == tmp_path / "d"
    assert data_dir.data_dir(env, tmp_path) == tmp_path / "d"


def test_stable_defaults_to_the_data_folder_in_the_stable_home(tmp_path, stable_root):
    env = {"LEDGER_STABLE_HOME": str(tmp_path / "home")}
    assert data_dir.data_dir(env, stable_root) == tmp_path / "home" / "data"


def test_every_state_path_lands_in_the_given_folder(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path))
    assert paths.db_path() == tmp_path / ".ledger" / "ledger.db"
    assert paths.history_db_path() == tmp_path / ".history" / "history.db"
    assert settings_store.settings_path() == tmp_path / ".ledger" / "settings.json"
    assert file_drop.drop_dir(__import__("os").environ) == tmp_path / ".ledger" / "transfer"
    for path in (
        paths.db_path(), paths.history_db_path(), settings_store.settings_path(),
        file_drop.drop_dir(__import__("os").environ),
    ):
        assert API_DIR not in path.parents


def test_the_per_file_settings_still_win(tmp_path, monkeypatch):
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("LEDGER_SETTINGS_PATH", str(tmp_path / "s.json"))
    monkeypatch.setenv("LEDGER_TRANSFER_DIR", str(tmp_path / "t"))
    assert settings_store.settings_path() == tmp_path / "s.json"
    assert file_drop.drop_dir(__import__("os").environ) == tmp_path / "t"


def test_unset_state_paths_are_the_ones_used_before(monkeypatch):
    assert paths.db_path() == API_DIR / ".ledger" / "ledger.db"
    assert paths.history_db_path() == API_DIR / ".history" / "history.db"
    assert settings_store.settings_path() == API_DIR / ".ledger" / "settings.json"
    assert file_drop.drop_dir({}) == API_DIR / ".ledger" / "transfer"
