"""The MCP key file: round trip, replace, remove, and that it holds hashes only."""

import json
from dataclasses import asdict

from app.repositories import mcp_key_store
from app.repositories.mcp_key_store import McpKey, McpKeyStore
from log_events import events

KEY_VALUE = "lk_this-key-value-must-never-be-written"


def make_key(key_id="k1", name="Laptop"):
    return McpKey(id=key_id, name=name, hash="a" * 64, created_at=100.0, last_used=None)


def test_save_then_load_round_trips_a_key(tmp_path):
    store = McpKeyStore(tmp_path / "mcp-keys.json")

    store.save(make_key())

    assert store.load() == [make_key()]


def test_save_replaces_the_key_with_the_same_id(tmp_path):
    store = McpKeyStore(tmp_path / "mcp-keys.json")
    store.save(make_key())

    store.save(McpKey("k1", "Laptop", "a" * 64, 100.0, 250.0))

    assert [key.last_used for key in store.load()] == [250.0]


def test_remove_deletes_the_key_and_reports_it(tmp_path):
    store = McpKeyStore(tmp_path / "mcp-keys.json")
    store.save(make_key("k1"))
    store.save(make_key("k2", "Phone"))

    assert store.remove("k1") is True

    assert [key.id for key in store.load()] == ["k2"]


def test_remove_reports_false_for_an_unknown_id(tmp_path):
    assert McpKeyStore(tmp_path / "mcp-keys.json").remove("nope") is False


def test_load_returns_nothing_when_the_file_is_absent_or_unreadable(tmp_path):
    path = tmp_path / "mcp-keys.json"
    assert McpKeyStore(path).load() == []

    path.write_text("{not json", encoding="utf-8")

    assert McpKeyStore(path).load() == []


def test_the_file_holds_the_hash_and_no_key_value(tmp_path):
    path = tmp_path / "mcp-keys.json"
    McpKeyStore(path).save(make_key())

    text = path.read_text(encoding="utf-8")

    assert KEY_VALUE not in text
    assert set(json.loads(text)["keys"][0]) == {"id", "name", "hash", "created_at", "last_used"}


def test_the_path_comes_from_the_env_var_else_the_data_folder(tmp_path, monkeypatch):
    monkeypatch.setenv(mcp_key_store.PATH_ENV, str(tmp_path / "custom.json"))
    assert mcp_key_store.mcp_keys_path() == tmp_path / "custom.json"

    monkeypatch.delenv(mcp_key_store.PATH_ENV)
    assert mcp_key_store.mcp_keys_path().name == "mcp-keys.json"


# ------------------------------------------------ the log: the file's last name and the error type only


def test_an_unreadable_key_file_logs_a_warning_with_its_name_and_error_type(tmp_path, logged):
    path = tmp_path / "private-folder" / "mcp-keys.json"
    path.parent.mkdir()
    path.write_text("{not json", encoding="utf-8")

    assert McpKeyStore(path).load() == []

    assert events(logged) == [("mcp_key.unreadable", "WARNING", {"name": "mcp-keys.json", "error_type": "JSONDecodeError"})]
    assert "private-folder" not in json.dumps(logged) and "Expecting" not in json.dumps(logged)


def test_a_missing_key_file_logs_nothing(tmp_path, logged):
    assert McpKeyStore(tmp_path / "mcp-keys.json").load() == []

    assert events(logged) == []


def test_a_bad_key_entry_is_skipped_with_one_warning_naming_the_file(tmp_path, logged):
    path = tmp_path / "private-folder" / "mcp-keys.json"
    path.parent.mkdir()
    path.write_text(json.dumps({"keys": [{"id": "broken"}, asdict(make_key())]}), encoding="utf-8")

    assert McpKeyStore(path).load() == [make_key()]

    assert events(logged) == [("mcp_key.entry_skipped", "WARNING", {"name": "mcp-keys.json"})]
    assert "private-folder" not in json.dumps(logged)
