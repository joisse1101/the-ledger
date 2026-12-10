"""MCP keys: creation rules, listing, revoking, and resolving a presented key."""

import json

import pytest

from app.repositories import mcp_key_store
from app.services import mcp_key_service
from app.services.errors import InvalidInput, NotFound
from log_events import events


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


@pytest.fixture(autouse=True)
def state(monkeypatch):
    clock = Clock()
    monkeypatch.setattr(mcp_key_service, "clock", clock)
    monkeypatch.setattr(mcp_key_service, "_stores", {})
    monkeypatch.setattr(mcp_key_service, "_cache", None)
    monkeypatch.setattr(mcp_key_service, "_last_persisted", {})
    return clock


def stored_last_used():
    entries = json.loads(mcp_key_store.mcp_keys_path().read_text(encoding="utf-8"))["keys"]
    return entries[0]["last_used"]


def test_create_returns_a_prefixed_256_bit_key_once():
    info, value = mcp_key_service.create("laptop")

    assert value.startswith("lk_")
    assert len(value) - len("lk_") >= 43  # token_urlsafe(32) is 43 characters: 256 bits
    assert "key" not in vars(info)
    assert mcp_key_service.resolve(value) == info.id


def test_create_trims_the_name():
    info, _ = mcp_key_service.create("  laptop  ")

    assert info.name == "laptop"


@pytest.mark.parametrize("name", ["", "   ", "x" * 65])
def test_create_refuses_an_empty_or_too_long_name(name):
    with pytest.raises(InvalidInput):
        mcp_key_service.create(name)

    assert mcp_key_service.list_keys() == []


def test_create_refuses_a_duplicate_name_ignoring_case():
    mcp_key_service.create("Laptop")

    with pytest.raises(InvalidInput):
        mcp_key_service.create(" laptop ")

    assert len(mcp_key_service.list_keys()) == 1


def test_list_shows_no_hash_or_value_and_sorts_by_creation(state):
    first, first_value = mcp_key_service.create("first")
    state.now += 10
    second, _ = mcp_key_service.create("second")

    keys = mcp_key_service.list_keys()

    assert [key.id for key in keys] == [first.id, second.id]
    assert set(vars(keys[0])) == {"id", "name", "created_at", "last_used"}
    assert keys[0].last_used is None
    assert first_value not in repr(keys)


def test_a_revoked_key_stops_resolving_at_once():
    info, value = mcp_key_service.create("laptop")
    assert mcp_key_service.resolve(value) == info.id

    mcp_key_service.revoke(info.id)

    assert mcp_key_service.resolve(value) is None
    assert mcp_key_service.list_keys() == []


def test_revoking_an_unknown_id_is_not_found():
    with pytest.raises(NotFound):
        mcp_key_service.revoke("nope")


def test_resolve_refuses_an_unknown_or_missing_key():
    mcp_key_service.create("laptop")

    assert mcp_key_service.resolve("lk_wrong") is None
    assert mcp_key_service.resolve(None) is None
    assert mcp_key_service.resolve("") is None


def test_resolve_sets_last_used_and_writes_it_at_most_once_a_minute(state):
    info, value = mcp_key_service.create("laptop")

    mcp_key_service.resolve(value)
    assert mcp_key_service.list_keys()[0].last_used is not None
    assert stored_last_used() == 1000.0

    state.now += 30
    mcp_key_service.resolve(value)
    assert stored_last_used() == 1000.0  # inside the minute: memory moves, the file does not

    state.now += 31
    mcp_key_service.resolve(value)
    assert stored_last_used() == 1061.0
    assert info.id == mcp_key_service.list_keys()[0].id


def test_keys_survive_a_fresh_cache():
    info, value = mcp_key_service.create("laptop")
    mcp_key_service._invalidate()

    assert mcp_key_service.resolve(value) == info.id


# ------------------------------------------------ the log: ids yes, key values and hashes never


def test_create_and_revoke_log_one_event_each_with_the_id_and_no_key_value(logged):
    info, value = mcp_key_service.create("laptop")
    mcp_key_service.revoke(info.id)

    assert events(logged) == [
        ("mcp_key.create", "INFO", {"id": info.id}),
        ("mcp_key.revoke", "INFO", {"id": info.id}),
    ]
    assert value not in json.dumps(logged)
    assert mcp_key_service._hash(value) not in json.dumps(logged)


def test_a_refused_create_or_revoke_logs_no_success_event(logged):
    mcp_key_service.create("Laptop")
    logged.clear()

    with pytest.raises(InvalidInput):
        mcp_key_service.create(" laptop ")
    with pytest.raises(InvalidInput):
        mcp_key_service.create("")
    with pytest.raises(NotFound):
        mcp_key_service.revoke("nope")

    assert events(logged) == []


def test_resolving_a_key_logs_nothing_and_never_the_presented_value(logged):
    _, value = mcp_key_service.create("laptop")
    logged.clear()

    mcp_key_service.resolve(value)
    mcp_key_service.resolve("lk_wrong")

    assert events(logged) == []
