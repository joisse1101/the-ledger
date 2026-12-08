"""Lineage storage: the `subagents` table, `transcripts.parent_session_id` and the links file."""

import json
import sqlite3
from datetime import datetime
from pathlib import Path

from app.repositories.db import connection, history, links, paths, scanner, snapshot

LEGACY_HISTORY_TABLE = """
    CREATE TABLE transcripts (
        session_id TEXT PRIMARY KEY, path TEXT NOT NULL, cwd TEXT NOT NULL, version TEXT NOT NULL,
        git_branch TEXT NOT NULL, started_at TEXT, updated_at TEXT, message_count INTEGER NOT NULL,
        cost REAL NOT NULL, context INTEGER, project TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
        last_message TEXT NOT NULL DEFAULT '', first_prompt TEXT NOT NULL DEFAULT ''
    )
"""


def _agent(agent_id="mock-agent-a", **overrides):
    record = {
        "agent_id": agent_id,
        "parent_agent_id": None,
        "agent_type": "Explore",
        "description": "look around",
        "model": "claude-sonnet-5",
        "started_at": datetime(2024, 1, 1, 10, 0, 0),
        "updated_at": datetime(2024, 1, 1, 10, 5, 0),
        "message_count": 2,
        "cost": 0.5,
        "unpriced_models": [],
        "depth": None,
    }
    record.update(overrides)
    return record


def _row(session_id, **overrides):
    row = {
        "session_id": session_id,
        "path": Path(f"/gone/{session_id}.jsonl"),
        "cwd": "/gone",
        "version": "1",
        "git_branch": "main",
        "started_at": datetime(2024, 1, 1, 10, 0, 0),
        "updated_at": datetime(2024, 1, 1, 10, 5, 0),
        "message_count": 1,
        "cost": 0.01,
        "cost_source": "estimated",
        "unpriced_models": [],
        "cost_state_flagged": False,
        "context": 100,
        "project": "gone",
        "title": "",
        "last_message": "",
        "first_prompt": "",
    }
    row.update(overrides)
    return row


def _names(conn, table):
    return {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}


# --- 2.1 schema ------------------------------------------------------------------------------


def test_existing_history_db_is_upgraded_in_place_and_keeps_its_rows(isolated_db):
    legacy = sqlite3.connect(paths.history_db_path())
    legacy.execute(LEGACY_HISTORY_TABLE)
    legacy.execute(
        "INSERT INTO transcripts (session_id, path, cwd, version, git_branch, message_count, cost, project)"
        " VALUES ('old', '/gone/old.jsonl', '/gone', '1', 'main', 3, 1.5, 'gone')"
    )
    legacy.commit()
    legacy.close()

    with connection.connect_history() as conn:
        assert "parent_session_id" in _names(conn, "transcripts")
        assert {"session_id", "agent_id", "parent_agent_id", "depth"} <= _names(conn, "subagents")

    (kept,) = history.fetch_history_transcripts()
    assert (kept["session_id"], kept["message_count"], kept["cost"]) == ("old", 3, 1.5)
    assert kept["parent_session_id"] is None


def test_fresh_snapshot_has_the_column_and_table_and_stores_subagents(isolated_db, write_config):
    write_config(isolated_db / "claude.json", {})
    folder = paths.projects_dir() / "f"
    folder.mkdir()
    (folder / "mock-session-a.jsonl").write_text(
        json.dumps({"type": "user", "sessionId": "mock-session-a", "message": {"content": "hi"}}) + "\n",
        encoding="utf-8",
    )
    agent_file = folder / "mock-session-a" / "subagents" / "agent-mock-agent-a.jsonl"
    agent_file.parent.mkdir(parents=True)
    agent_file.write_text(
        json.dumps(
            {
                "type": "assistant",
                "timestamp": "2024-01-01T10:05:00Z",
                "message": {"id": "m1", "model": "claude-sonnet-5", "usage": {"output_tokens": 5}},
            }
        )
        + "\n",
        encoding="utf-8",
    )

    snapshot.refresh()

    with connection.connect() as conn:
        assert "parent_session_id" in _names(conn, "transcripts")
        agents = conn.execute("SELECT * FROM subagents").fetchall()
    assert [(a["session_id"], a["agent_id"], a["depth"]) for a in agents] == [
        ("mock-session-a", "mock-agent-a", None)
    ]


# --- 2.2 history upsert ----------------------------------------------------------------------


def test_pruned_session_keeps_its_parent_id_and_subagents(isolated_db):
    history.upsert_history_transcripts(
        [_row("mock-session-b", parent_session_id="mock-session-a", subagents=[_agent()])]
    )

    # The next backup no longer sees the session on disk, so it is not in the scan at all.
    history.upsert_history_transcripts([_row("mock-session-c")])

    rows = {r["session_id"]: r for r in history.fetch_history_transcripts()}
    assert rows["mock-session-b"]["parent_session_id"] == "mock-session-a"
    (agent,) = history.fetch_history_subagents(["mock-session-b"])
    assert (agent["agent_id"], agent["agent_type"], agent["cost"]) == ("mock-agent-a", "Explore", 0.5)
    assert agent["depth"] is None


def test_live_scan_wins_on_subagent_upsert_without_duplicating(isolated_db):
    history.upsert_history_transcripts([_row("mock-session-a", subagents=[_agent(cost=0.5)])])
    history.upsert_history_transcripts(
        [_row("mock-session-a", subagents=[_agent(cost=0.9, depth=2), _agent("mock-agent-b")])]
    )

    agents = {a["agent_id"]: a for a in history.fetch_history_subagents()}
    assert set(agents) == {"mock-agent-a", "mock-agent-b"}
    assert (agents["mock-agent-a"]["cost"], agents["mock-agent-a"]["depth"]) == (0.9, 2)


def test_live_parent_id_replaces_the_stored_one(isolated_db):
    history.upsert_history_transcripts([_row("s", parent_session_id="old-parent")])
    history.upsert_history_transcripts([_row("s", parent_session_id="new-parent")])

    assert history.fetch_history_transcripts()[0]["parent_session_id"] == "new-parent"


# --- 2.3 links file --------------------------------------------------------------------------


def _write_links(*lines):
    paths.session_links_path().write_text("\n".join(lines) + "\n", encoding="utf-8")


def _link(child, parent):
    return json.dumps({"child": child, "parent": parent, "at": "2024-01-01T10:00:00Z", "source": "hook"})


def test_read_links_is_empty_when_the_file_is_missing(isolated_db):
    assert links.read_links() == {}


def test_read_links_skips_malformed_lines(isolated_db):
    _write_links("not json", "[1, 2]", json.dumps({"child": "b"}), json.dumps({"child": 1, "parent": "a"}),
                 _link("b", "a"))

    assert links.read_links() == {"b": "a"}


def test_read_links_counts_repeated_records_once(isolated_db):
    _write_links(_link("b", "a"), _link("b", "a"))

    assert links.read_links() == {"b": "a"}


def test_read_links_keeps_the_earliest_parent_per_child(isolated_db):
    _write_links(_link("c", "a"), _link("c", "b"))

    assert links.read_links() == {"c": "a"}


def test_read_links_drops_self_links(isolated_db):
    _write_links(_link("a", "a"), _link("b", "a"))

    assert links.read_links() == {"b": "a"}


def test_resolve_parents_drops_the_link_that_closes_a_cycle(isolated_db):
    parent_of = {"b": "a", "c": "b", "a": "c"}

    assert links.resolve_parents(parent_of, {"a", "b", "c"}) == {"b": "a", "c": "b"}


def test_resolve_parents_treats_a_missing_parent_as_none(isolated_db):
    assert links.resolve_parents({"b": "gone", "c": "b"}, {"b", "c"}) == {"c": "b"}


def test_read_links_rereads_only_when_the_file_changed(isolated_db, monkeypatch):
    _write_links(_link("b", "a"))
    links.read_links()
    calls = []
    original = links._parse_links
    monkeypatch.setattr(links, "_parse_links", lambda p: calls.append(p) or original(p))

    links.read_links()
    assert calls == []

    _write_links(_link("b", "a"), _link("c", "a"))
    assert links.read_links() == {"b": "a", "c": "a"}
    assert len(calls) == 1


def _write_session(name):
    folder = paths.projects_dir() / "f"
    folder.mkdir(exist_ok=True)
    (folder / f"{name}.jsonl").write_text(
        json.dumps({"type": "user", "sessionId": name, "message": {"content": "hi"}}) + "\n",
        encoding="utf-8",
    )


def test_scan_fills_parent_session_id_from_links(isolated_db):
    _write_session("mock-session-a")
    _write_session("mock-session-b")
    _write_links(_link("mock-session-b", "mock-session-a"))

    rows = {r["session_id"]: r for r in scanner.scan_transcripts({})}

    assert rows["mock-session-b"]["parent_session_id"] == "mock-session-a"
    assert rows["mock-session-a"]["parent_session_id"] is None


def test_scan_counts_a_parent_that_only_history_holds(isolated_db):
    history.upsert_history_transcripts([_row("mock-session-a")])
    _write_session("mock-session-b")
    _write_links(_link("mock-session-b", "mock-session-a"))

    (row,) = scanner.scan_transcripts({})

    assert row["parent_session_id"] == "mock-session-a"


def test_scan_treats_a_parent_in_neither_store_as_none(isolated_db):
    _write_session("mock-session-b")
    _write_links(_link("mock-session-b", "mock-session-gone"))

    (row,) = scanner.scan_transcripts({})

    assert row["parent_session_id"] is None
