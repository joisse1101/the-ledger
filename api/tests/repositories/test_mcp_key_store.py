"""The MCP key file: round trip, replace, remove, and that it holds hashes only."""

import json

from app.repositories import mcp_key_store
from app.repositories.mcp_key_store import McpKey, McpKeyStore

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
