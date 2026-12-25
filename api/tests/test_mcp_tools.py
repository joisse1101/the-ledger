"""The MCP tools over throwaway ~/.claude fixtures, called through `POST /api/mcp`."""

import inspect
import json
import sys
from pathlib import Path

if sys.platform == "win32":
    import _winapi

import pytest
from fastapi.testclient import TestClient
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.tools.base import Tool

from app import deps, main as app_main
from app.mcp import tools
from app.repositories import session_log_store
from app.repositories.db import connection, paths, snapshot
from app.services import (
    checkpoint_service, handover_files, handover_service, mcp_key_service, message_service, overview_service, session_service,
)
from app.services.errors import Forbidden
from app.services.session_service import detail as session_detail
from log_events import named
from test_api_data import _add_session, _live_session, _use_live
from test_mcp_endpoint import HEADERS

EXPECTED_TOOLS = {
    "list_projects", "list_sessions", "get_session", "get_overview", "list_live_sessions", "read_messages",
    "log_checkpoint", "get_progress_report", "get_follow_up_trace", "save_handover",
}
WRITE_TOOLS = {"log_checkpoint", "save_handover"}


@pytest.fixture
def seeded(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(
        isolated_db / "claude.json",
        {"/h/alpha": {"hasTrustDialogAccepted": True, "lastSessionId": "bbb-2"}, "/h/beta": {}},
    )
    _add_session(isolated_db, write_transcript, "aaa-1", "/h/alpha", branch="main", ts="2024-01-01T10:00:00Z")
    _add_session(isolated_db, write_transcript, "bbb-2", "/h/alpha", branch="dev", ts="2024-01-02T10:00:00Z")
    _add_session(isolated_db, write_transcript, "ccc-3", "/h/beta", branch="main", ts="2024-01-03T10:00:00Z")
    snapshot.refresh()
    _use_live(monkeypatch, [_live_session("live-1")])
    return isolated_db


@pytest.fixture
def client(seeded):
    with TestClient(
        app_main.create_app(),
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
    ) as running:
        running.seeded_root = seeded
        yield running


_ids = iter(range(2, 10_000))


def _rpc(client, method, params=None):
    body = {"jsonrpc": "2.0", "id": next(_ids), "method": method, "params": params or {}}
    response = client.post("/api/mcp", json=body, headers=HEADERS)
    assert response.status_code == 200
    return response.json()["result"]


def call(client, name, **arguments):
    """The tool's result: its parsed JSON, or the error text when the call failed."""
    result = _rpc(client, "tools/call", {"name": name, "arguments": arguments})
    text = result["content"][0]["text"]
    if result.get("isError"):
        return None, text
    return json.loads(text), None


def _route(client, path, **params):
    return client.get(path, params=params, headers={"X-Requested-With": "ledger"}).json()


def test_list_projects_equals_the_projects_route(client):
    body, error = call(client, "list_projects")
    assert error is None
    assert body == _route(client, "/api/projects")
    assert {p["path"] for p in body["projects"]} == {"/h/alpha", "/h/beta"}


def test_list_sessions_equals_the_transcripts_route(client):
    body, error = call(client, "list_sessions")
    assert error is None
    assert body == _route(client, "/api/transcripts")


def test_list_sessions_project_and_branch_filter_returns_matches_and_total(client):
    body, _ = call(client, "list_sessions", project="alpha", branch="main")
    assert [s["session_id"] for s in body["items"]] == ["aaa-1"]
    assert body["total"] == 1
    assert body == _route(client, "/api/transcripts", project="alpha", branch="main")


def test_list_sessions_pages_report_the_overall_total(client):
    body, _ = call(client, "list_sessions", limit=1, offset=1, sort="session_id", direction="asc")
    assert [s["session_id"] for s in body["items"]] == ["bbb-2"]
    assert body["total"] == 3


def test_list_sessions_accepts_the_largest_limit(client):
    body, error = call(client, "list_sessions", limit=200)
    assert error is None
    assert body["total"] == 3


def test_list_sessions_limit_201_errors_and_returns_no_sessions(client):
    body, error = call(client, "list_sessions", limit=201)
    assert body is None
    assert "limit is too large" in error


@pytest.mark.parametrize("arguments", [{"limit": 0}, {"offset": -1}, {"sort": "nonsense"}])
def test_list_sessions_bad_arguments_error(client, arguments):
    body, error = call(client, "list_sessions", **arguments)
    assert body is None
    assert error


def test_get_session_equals_the_session_route(client):
    body, error = call(client, "get_session", session_id="aaa-1")
    assert error is None
    route = _route(client, "/api/sessions/aaa-1")
    # The route adds what the card needs (handover, follow-up links, status, flag count); the tool carries none of it.
    card_only = ("handover", "follow_up", "status", "status_label", "quiet_minutes", "flag_count")
    assert body == {k: v for k, v in route.items() if k not in card_only}
    assert body["session_id"] == "aaa-1"


@pytest.mark.parametrize("session_id", ["../secrets", "a/b", "x" * 65, ""])
def test_get_session_malformed_id_errors_without_reading_a_file(client, monkeypatch, session_id):
    def forbidden(*args, **kwargs):
        raise AssertionError("a file was read")

    monkeypatch.setattr(session_service, "_find_transcript", forbidden)
    monkeypatch.setattr(session_detail, "load_detail", forbidden)
    body, error = call(client, "get_session", session_id=session_id)
    assert body is None
    assert "not well-formed" in error


def test_get_session_unknown_id_errors_without_reading_a_transcript_file(client, monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("a transcript file was read")

    monkeypatch.setattr(session_detail, "load_detail", forbidden)
    body, error = call(client, "get_session", session_id="no-such-session")
    assert body is None
    assert "unknown session" in error


def test_get_overview_equals_the_overview_route(client):
    body, error = call(client, "get_overview")
    assert error is None
    assert body == _route(client, "/api/overview")


def test_get_overview_for_a_project_group_and_range_equals_the_route(client):
    body, error = call(client, "get_overview", time_range="Past week", project="/h/alpha", group_by="branch")
    assert error is None
    assert body == _route(client, "/api/overview", range="Past week", project="/h/alpha", group_by="branch")


@pytest.mark.parametrize(
    "arguments",
    [{"time_range": "Someday"}, {"group_by": "nonsense"}, {"project": "/h/unknown"}, {"bucket_minutes": 7}],
)
def test_get_overview_bad_choices_error(client, arguments):
    body, error = call(client, "get_overview", **arguments)
    assert body is None
    assert error


def test_list_live_sessions_equals_the_live_route(client):
    body, error = call(client, "list_live_sessions")
    assert error is None
    assert [s["session_id"] for s in body["sessions"]] == ["live-1"]
    assert body == _route(client, "/api/live")


def test_the_tool_list_is_exactly_the_expected_tools_and_only_log_checkpoint_and_save_handover_write(client):
    tools = _rpc(client, "tools/list")["tools"]
    assert {t["name"] for t in tools} == EXPECTED_TOOLS
    assert len(tools) == len(EXPECTED_TOOLS)
    for tool in tools:
        assert tool["annotations"]["readOnlyHint"] is (tool["name"] not in WRITE_TOOLS), tool["name"]
        assert tool["description"], tool["name"]


def test_no_tool_starts_a_claude_run_and_the_progress_report_makes_no_cli_call(client, monkeypatch):
    from app.services import checkpoint_service, claude_run_service, handover_service

    asked = []

    class Spy:
        def ask(self, prompt, model="haiku"):
            asked.append(model)
            return "x"

    monkeypatch.setattr(checkpoint_service, "cli", Spy())
    monkeypatch.setattr(handover_service, "cli", Spy())
    names = {t["name"] for t in _rpc(client, "tools/list")["tools"]}
    claude_words = ("summar", "handover", "estimate", "claude")
    # save_handover stores a file the session wrote itself; its own tests check that it starts no run.
    assert not [n for n in names - WRITE_TOOLS if any(word in n for word in claude_words)]
    result, error = call(client, "get_progress_report", time_range="month", include_ongoing=True)
    assert error is None and "missing_notes" not in result and "run" not in result
    assert asked == [] and claude_run_service.get(claude_run_service.REPORT_KEY) is None


def _stored_state(root):
    # The log folder is left out: the app logs each request, and a log line is not stored state.
    logs = root / "logs"
    return {
        str(path.relative_to(root)): path.read_bytes()
        for path in sorted(root.rglob("*"))
        if path.is_file() and logs not in path.parents
    }


def test_calling_every_tool_changes_no_state(client, seeded):
    number = _handover_follow_up(client)
    calls = {
        "get_follow_up_trace": {"number": number},
        "list_projects": {},
        "list_sessions": {"project": "alpha"},
        "get_session": {"session_id": "aaa-1"},
        "get_overview": {},
        "list_live_sessions": {},
        "read_messages": {"session_id": "aaa-1", "include_tool_results": True},
        "get_progress_report": {"time_range": "month", "include_ongoing": True},
    }
    assert set(calls) == EXPECTED_TOOLS - WRITE_TOOLS
    # Any first read of the sessions creates an empty history.db; that is the dashboard's doing, so
    # it is made before the baseline is taken.
    _route(client, "/api/transcripts")
    stored_before = _stored_state(seeded)
    live_before = deps.live.get()
    prompts_before = deps.decisions.peek("live-1")

    for name, arguments in calls.items():
        _, error = call(client, name, **arguments)
        assert error is None, name

    assert _stored_state(seeded) == stored_before
    assert deps.live.get() == live_before
    assert deps.decisions.peek("live-1") == prompts_before


# --- read_messages ---------------------------------------------------------------------------------

def _entry(kind, content, **extra):
    return {"type": kind, "timestamp": "2024-01-01T10:00:00Z", "message": {"content": content}, **extra}


def _write_conversation(seeded, write_transcript, session_id="aaa-1", cwd="/h/alpha", extra=()):
    folder = paths.sanitize_project_path(cwd)
    write_transcript(
        seeded / "projects" / folder / f"{session_id}.jsonl",
        [
            _entry("user", "question", cwd=cwd, sessionId=session_id),
            _entry("assistant", [{"type": "thinking", "thinking": "hm"}, {"type": "tool_use", "name": "Bash", "input": {"command": "ls"}}]),
            _entry("user", [{"type": "tool_result", "tool_use_id": "t", "content": "a.txt"}]),
            _entry("assistant", [{"type": "text", "text": "answer"}]),
            *extra,
        ],
    )
    return seeded / "projects" / folder / f"{session_id}.jsonl"


def test_read_messages_default_leaves_out_tool_activity(client, seeded, write_transcript):
    _write_conversation(seeded, write_transcript)

    body, error = call(client, "read_messages", session_id="aaa-1")

    assert error is None
    assert [(m["role"], m["kind"], m["text"]) for m in body["messages"]] == [
        ("user", "text", "question"), ("assistant", "text", "answer"),
    ]
    assert body["has_more"] is False


def test_read_messages_with_the_flag_returns_calls_and_results_in_order(client, seeded, write_transcript):
    _write_conversation(seeded, write_transcript)

    body, error = call(client, "read_messages", session_id="aaa-1", include_tool_results=True)

    assert error is None
    assert [m["kind"] for m in body["messages"]] == ["text", "tool_use", "tool_result", "text"]
    assert body["messages"][1]["name"] == "Bash"
    assert json.loads(body["messages"][1]["input"]) == {"command": "ls"}
    assert body["messages"][2]["text"] == "a.txt"
    assert body["messages"][2]["truncated"] is False


def test_read_messages_pages_with_has_more(client, seeded, write_transcript):
    _write_conversation(seeded, write_transcript)

    first, _ = call(client, "read_messages", session_id="aaa-1", include_tool_results=True, limit=3)
    last, _ = call(client, "read_messages", session_id="aaa-1", include_tool_results=True, limit=3, offset=3)
    exact, _ = call(client, "read_messages", session_id="aaa-1", include_tool_results=True, limit=4)
    beyond, _ = call(client, "read_messages", session_id="aaa-1", offset=10)

    assert (len(first["messages"]), first["has_more"]) == (3, True)
    assert ([m["text"] for m in last["messages"]], last["has_more"]) == (["answer"], False)
    assert (len(exact["messages"]), exact["has_more"]) == (4, False)
    assert (beyond["messages"], beyond["has_more"]) == ([], False)


def test_read_messages_cuts_a_long_result_and_marks_it(client, seeded, write_transcript):
    long_result = _entry("user", [{"type": "tool_result", "content": "x" * 20_001}])
    _write_conversation(seeded, write_transcript, extra=[long_result])

    body, _ = call(client, "read_messages", session_id="aaa-1", include_tool_results=True)

    cut = body["messages"][-1]
    assert (len(cut["text"]), cut["truncated"]) == (20_000, True)


def test_read_messages_limit_201_and_bad_paging_error(client, seeded, write_transcript):
    _write_conversation(seeded, write_transcript)

    for arguments in ({"limit": 201}, {"limit": 0}, {"offset": -1}):
        body, error = call(client, "read_messages", session_id="aaa-1", **arguments)
        assert body is None and error, arguments


def test_read_messages_unknown_session_errors(client):
    body, error = call(client, "read_messages", session_id="no-such-session")

    assert body is None
    assert "unknown session" in error


@pytest.mark.parametrize("session_id", ["../secrets", "a/b", "x" * 65, ""])
def test_read_messages_malformed_id_errors_without_reading_a_file(client, monkeypatch, session_id):
    def forbidden(*args, **kwargs):
        raise AssertionError("a file was read")

    monkeypatch.setattr(session_service, "_find_transcript", forbidden)
    body, error = call(client, "read_messages", session_id=session_id)

    assert body is None
    assert "not well-formed" in error


def test_read_messages_removed_transcript_says_no_longer_available(client, seeded, write_transcript):
    path = _write_conversation(seeded, write_transcript)
    path.unlink()

    body, error = call(client, "read_messages", session_id="aaa-1")

    assert body is None
    assert "no longer available" in error


def test_read_messages_stops_reading_after_the_page_and_one_more(client, seeded, write_transcript, monkeypatch):
    path = _write_conversation(seeded, write_transcript, extra=[_entry("user", f"m{i}") for i in range(500)])
    seen = []
    real_parse = message_service.parse_messages

    def counting(lines, include):
        for line in lines:
            seen.append(line)
            yield line
    monkeypatch.setattr(message_service, "parse_messages", lambda lines, include: real_parse(counting(lines, include), include))

    body, _ = call(client, "read_messages", session_id="aaa-1", limit=1)

    assert body["has_more"] is True
    assert len(seen) < 10
    assert path.is_file()


# ---------------------------------------------------------------- lineage


@pytest.fixture
def linked(client):
    """mock-child started by aaa-1, which has one subagent; the MCP client sees the same snapshot."""
    paths.session_links_path().write_text(
        json.dumps({"child": "bbb-2", "parent": "aaa-1", "at": "2024-01-01T10:00:00Z", "source": "hook"}) + "\n",
        encoding="utf-8",
    )
    snapshot.refresh()
    with connection.connect() as conn:
        conn.execute(
            "INSERT INTO subagents (session_id, agent_id, agent_type, model, started_at, cost)"
            " VALUES ('aaa-1', 'mock-agent-a', 'Explore', 'claude-sonnet-5', '2024-01-01T10:01:00+00:00', 0.5)"
        )
    return client


def test_list_sessions_lists_a_child_with_its_parent_id(linked):
    body, error = call(linked, "list_sessions")
    assert error is None
    rows = {s["session_id"]: s for s in body["items"]}
    assert rows["bbb-2"]["parent_session_id"] == "aaa-1"
    assert rows["aaa-1"]["parent_session_id"] is None
    assert body["total"] == 3


def test_get_session_returns_parent_subagents_and_children(linked):
    parent, _ = call(linked, "get_session", session_id="aaa-1")
    assert [a["agent_id"] for a in parent["subagents"]] == ["mock-agent-a"]
    assert parent["subagents"][0]["cost"] == 0.5
    assert [c["session_id"] for c in parent["children"]] == ["bbb-2"]
    child, _ = call(linked, "get_session", session_id="bbb-2")
    assert child["parent"]["session_id"] == "aaa-1"


# --- the log: one `mcp.tool_call` per call, no arguments, no results -------------------------------------

EVERY_TOOL_CALL = [
    ("list_projects", {}),
    ("list_sessions", {"project": "alpha"}),
    ("get_session", {"session_id": "aaa-1"}),
    ("get_overview", {}),
    ("list_live_sessions", {}),
    ("read_messages", {"session_id": "aaa-1"}),
]
MOCK_KEY_ACCESS_TOKEN = "mock-access-token"


def _tool_calls(logged):
    return named(logged, "mcp.tool_call")


@pytest.fixture
def keyed_client(seeded, monkeypatch):
    """A client on the LAN with a fresh MCP key, with Remote mode on: `(client, key id, key value)`."""
    monkeypatch.setattr(mcp_key_service, "_stores", {})
    monkeypatch.setattr(mcp_key_service, "_cache", None)
    monkeypatch.setattr(mcp_key_service, "_last_persisted", {})
    monkeypatch.setattr(deps, "access_token", MOCK_KEY_ACCESS_TOKEN)
    info, value = mcp_key_service.create("laptop")
    with TestClient(
        app_main.create_app(),
        base_url="http://192.168.1.20:8501",
        client=("192.168.1.50", 5000),
        headers={"Authorization": f"Bearer {value}"},
    ) as running:
        yield running, info.id, value


def test_the_wrapper_leaves_every_tools_schemas_as_the_sdk_derives_them_from_the_function(client):
    listed = {tool["name"]: tool for tool in _rpc(client, "tools/list")["tools"]}

    for name in EXPECTED_TOOLS:
        derived = Tool.from_function(getattr(tools, name))
        assert listed[name]["inputSchema"] == derived.parameters, name
        assert listed[name].get("outputSchema") == derived.output_schema, name
        assert "ctx" not in json.dumps(listed[name]["inputSchema"]), name


@pytest.mark.parametrize(("name", "arguments"), EVERY_TOOL_CALL)
def test_each_tool_call_logs_one_event_for_a_local_caller(client, logged, name, arguments):
    _, error = call(client, name, **arguments)

    assert error is None
    (line,) = _tool_calls(logged)
    attributes = line["attributes"]
    assert (line["severity_text"], attributes["tool"], attributes["client"], attributes["result"]) == (
        "INFO", name, "local", "ok",
    )
    assert isinstance(attributes["duration_ms"], float) and attributes["duration_ms"] >= 0
    assert set(attributes) == {"event", "tool", "client", "duration_ms", "result"}


def test_a_call_with_a_key_logs_the_key_id_unmasked(keyed_client, logged):
    running, key_id, value = keyed_client

    _, error = call(running, "list_live_sessions")
    _, other_error = call(running, "get_overview")

    assert (error, other_error) == (None, None)
    assert [(line["attributes"]["tool"], line["attributes"]["client"]) for line in _tool_calls(logged)] == [
        ("list_live_sessions", key_id), ("get_overview", key_id),
    ]
    assert key_id != "***" and value not in json.dumps(logged)


def test_a_tool_that_raises_logs_a_warning_with_the_error_type_and_no_message(client, logged):
    body, error = call(client, "get_session", session_id="no-such-session")

    assert body is None and "unknown session" in error
    (line,) = _tool_calls(logged)
    assert (line["severity_text"], line["attributes"]["result"], line["attributes"]["error_type"]) == (
        "WARNING", "error", "ToolError",
    )
    assert "unknown session" not in json.dumps(logged) and "no-such-session" not in json.dumps(logged)


def test_a_tool_that_crashes_logs_a_warning_and_the_client_still_gets_an_error(client, logged, monkeypatch):
    def crash(*args, **kwargs):
        raise RuntimeError("mock-private-detail")

    monkeypatch.setattr(overview_service, "get_overview", crash)

    body, error = call(client, "get_overview")

    assert body is None and error
    (line,) = _tool_calls(logged)
    assert (line["severity_text"], line["attributes"]["error_type"]) == ("WARNING", "RuntimeError")
    assert "mock-private-detail" not in json.dumps(logged)


def test_no_argument_or_result_data_reaches_any_record(client, logged, seeded, write_transcript):
    _write_conversation(seeded, write_transcript)

    call(client, "list_sessions", q="mock-search-text", project="alpha", branch="main")
    call(client, "read_messages", session_id="aaa-1", include_tool_results=True)
    call(client, "list_projects")

    dumped = json.dumps(logged)
    for private in ("mock-search-text", "alpha", "aaa-1", "question", "answer", "a.txt", "/h/beta"):
        assert private not in dumped, private
    assert len(_tool_calls(logged)) == 3


def test_the_line_carries_the_trace_id_of_the_request(client, logged):
    body = {"jsonrpc": "2.0", "id": next(_ids), "method": "tools/call", "params": {"name": "list_projects", "arguments": {}}}

    response = client.post("/api/mcp", json=body, headers=HEADERS)

    (line,) = _tool_calls(logged)
    assert response.status_code == 200
    assert line["trace_id"] == response.headers["x-request-id"]


def test_a_sync_tool_stays_sync_an_async_one_stays_async_and_each_gains_one_context_parameter():
    def plain(value: int = 1) -> int:
        return value

    async def waiting(ctx: Context, value: int = 1) -> int:
        return value

    wrapped_plain, wrapped_waiting = tools._with_logging(plain), tools._with_logging(waiting)

    assert (inspect.iscoroutinefunction(wrapped_plain), inspect.iscoroutinefunction(wrapped_waiting)) == (False, True)
    assert list(inspect.signature(wrapped_plain).parameters) == ["value", "ctx"]
    assert list(inspect.signature(wrapped_waiting).parameters) == ["ctx", "value"]
    assert (wrapped_plain.__name__, wrapped_waiting.__name__) == ("plain", "waiting")


# --- log_checkpoint: a session writes only its own note -----------------------------------------------

def _notes(session_id):
    from app.repositories import session_log_store

    return [c for c in session_log_store.list_checkpoints(session_id) if c["source"] == "session"]


def test_log_checkpoint_saves_a_note_for_a_live_session(client):
    body, error = call(client, "log_checkpoint", session_id="live-1", note="  finished the parser  ")

    assert error is None and body["session_id"] == "live-1"
    assert [c["summary"] for c in _notes("live-1")] == ["finished the parser"]


def test_log_checkpoint_refuses_a_session_that_is_not_live(client):
    body, error = call(client, "log_checkpoint", session_id="aaa-1", note="x")

    assert body is None and "not running" in error
    assert _notes("aaa-1") == []


def test_log_checkpoint_refuses_another_sessions_header(client):
    response = client.post(
        "/api/mcp",
        json={"jsonrpc": "2.0", "id": 99, "method": "tools/call",
              "params": {"name": "log_checkpoint", "arguments": {"session_id": "live-1", "note": "x"}}},
        headers={**HEADERS, "X-Ledger-Session": "someone-else"},
    )

    assert response.json()["result"]["isError"] is True
    assert _notes("live-1") == []


def test_log_checkpoint_refuses_an_empty_note(client):
    body, error = call(client, "log_checkpoint", session_id="live-1", note="   ")
    assert body is None and "needs text" in error


def test_log_checkpoint_from_a_remote_key_is_refused(monkeypatch, seeded):
    from app.services import checkpoint_service

    try:
        checkpoint_service.log_session_note("live-1", "x", local=False)
    except Exception as err:
        assert "this machine" in str(err)
    else:
        raise AssertionError("a remote caller wrote a checkpoint")


# --- save_handover: a session saves the file it wrote itself -----------------------------------------

_HANDOVER_NAME = "handover-mock-work-live-1.md"


@pytest.fixture
def live_files(client, write_transcript):
    """The live session's transcript and its memory folder."""
    root = client.seeded_root
    _add_session(root, write_transcript, "live-1", "/h/alpha")
    folder = root / "projects" / paths.sanitize_project_path("/h/alpha") / "memory"
    folder.mkdir()
    return folder


def _write_handover(folder, text="## Goal\nfinish the parser\n", name=_HANDOVER_NAME):
    (folder / name).write_text(text, encoding="utf-8")
    return name


def _save(client, file_name=_HANDOVER_NAME, session_id="live-1", **more):
    return call(client, "save_handover", session_id=session_id, file_name=file_name, **more)


def _handovers():
    return session_log_store.latest_handover("live-1"), session_log_store.list_follow_ups()


def _nothing_saved():
    return _handovers() == (None, [])


def test_save_handover_makes_a_waiting_follow_up_from_the_file_without_a_claude_run(client, live_files, monkeypatch):
    class Refuses:
        def ask(self, prompt, model="haiku"):
            raise AssertionError("a Claude run was started")

    monkeypatch.setattr(checkpoint_service, "cli", Refuses())
    monkeypatch.setattr(handover_service, "cli", Refuses())
    text = "---\nname: Handover: mock\ntype: project\n---\n\n## Goal\nfinish the parser\n"
    _write_handover(live_files, text)

    body, error = _save(client, note="  check week 53  ")

    assert error is None
    handover, [follow_up] = _handovers()
    assert body == {
        "number": follow_up["id"], "title": follow_up["title"], "session_id": "live-1", "file_name": _HANDOVER_NAME,
    }
    assert (follow_up["kind"], follow_up["status"], follow_up["note"]) == ("handover", "waiting", "check week 53")
    assert (handover["text"], handover["pointer"], handover["source"], handover["message_count"]) == (
        "## Goal\nfinish the parser", _HANDOVER_NAME, "session", None,
    )
    assert sorted(p.name for p in live_files.iterdir()) == [_HANDOVER_NAME]


def test_save_handover_again_while_waiting_updates_the_same_follow_up(client, live_files):
    _write_handover(live_files)
    first, _ = _save(client, note="first note")
    _write_handover(live_files, "## Goal\nmoved on\n")

    second, error = _save(client)

    assert error is None and second["number"] == first["number"]
    handover, [follow_up] = _handovers()
    assert handover["text"] == "## Goal\nmoved on" and follow_up["note"] == "first note"


def test_a_saved_handover_is_found_when_the_session_works_in_another_folder(client, live_files, tmp_path):
    _write_handover(live_files)
    _save(client)
    handover, _ = _handovers()

    found = handover_files.handover_path(str(tmp_path / "elsewhere"), handover)

    assert found == live_files / _HANDOVER_NAME


def test_save_handover_takes_a_file_of_exactly_the_limit(client, live_files):
    _write_handover(live_files, "x" * handover_service.MAX_HANDOVER_CHARS)

    _, error = _save(client)

    assert error is None


@pytest.mark.parametrize("content, words", [
    (None, "There is no file"),
    (b"", "is empty"),
    (b"---\nname: x\n---\n\n  \n", "is empty"),
    (b"x" * 8001, "longer than 8000 characters"),
    (b"x" * 100_000, "longer than 8000 characters"),
    (b"\xff\xfe not text", "not UTF-8"),
])
def test_save_handover_refuses_a_missing_empty_too_long_or_binary_file(client, live_files, content, words):
    if content is not None:
        (live_files / _HANDOVER_NAME).write_bytes(content)

    body, error = _save(client)

    assert body is None and words in error
    assert _nothing_saved()


@pytest.mark.parametrize("file_name", [
    "memory/handover-x.md", "memory\\handover-x.md", "../handover-x.md", "handover-..md", "handover-x/../y.md",
    "C:handover-x.md", "C:\\mock\\handover-x.md", "/mock/handover-x.md", "handover-x.md:stream", "notes.md",
    "handover-x.txt",
])
def test_save_handover_refuses_a_path_or_another_name_without_reading_a_file(client, live_files, monkeypatch, file_name):
    def forbidden(*args, **kwargs):
        raise AssertionError("a file was opened")

    monkeypatch.setattr(Path, "resolve", forbidden)

    body, error = _save(client, file_name=file_name)

    assert body is None and "only the file's name" in error
    assert _nothing_saved()


def test_save_handover_refuses_a_folder_of_that_name(client, live_files):
    (live_files / _HANDOVER_NAME).mkdir()

    body, error = _save(client)

    assert body is None and "is not a file" in error
    assert _nothing_saved()


def test_save_handover_refuses_a_link_that_leads_out(client, live_files, seeded):
    outside = seeded / "handover-outside.md"
    outside.write_text("mock secret", encoding="utf-8")
    try:
        (live_files / _HANDOVER_NAME).symlink_to(outside)
    except OSError:
        pytest.skip("this account may not make symbolic links")

    body, error = _save(client)

    assert body is None and "leads outside" in error
    assert _nothing_saved()


@pytest.mark.skipif(sys.platform != "win32", reason="junctions are a Windows link")
def test_save_handover_refuses_a_memory_folder_that_is_a_junction(client, live_files, seeded):
    outside = seeded / "elsewhere"
    outside.mkdir()
    _write_handover(outside)
    live_files.rmdir()
    _winapi.CreateJunction(str(outside), str(live_files))

    body, error = _save(client)

    assert body is None and "leads outside" in error
    assert _nothing_saved()


def test_save_handover_refuses_a_session_that_is_not_live_or_another_sessions_header(client, live_files):
    _write_handover(live_files)

    body, error = _save(client, session_id="aaa-1")
    response = client.post(
        "/api/mcp",
        json={"jsonrpc": "2.0", "id": 98, "method": "tools/call", "params": {
            "name": "save_handover", "arguments": {"session_id": "live-1", "file_name": _HANDOVER_NAME}}},
        headers={**HEADERS, "X-Ledger-Session": "someone-else"},
    )

    assert body is None and "not running" in error
    assert response.json()["result"]["isError"] is True
    assert "can only save a handover for itself" in response.json()["result"]["content"][0]["text"]
    assert _nothing_saved() and session_log_store.latest_handover("aaa-1") is None


def test_save_handover_refuses_a_remote_caller(client, live_files):
    _write_handover(live_files)

    with pytest.raises(Forbidden, match="Only a session on this machine can save a handover"):
        handover_service.save_from_session("live-1", _HANDOVER_NAME, "", local=False)

    assert _nothing_saved()


# --- get_follow_up_trace: where a follow-up went --------------------------------------------------------------------


def _handover_follow_up(seeded_client):
    from app.services import follow_up_service, session_log_service
    handover = session_log_service.save_handover("aaa-1", "## Goal\nsecret handover text", "handover-x.md", message_count=1)
    return follow_up_service.create_for_handover("aaa-1", handover)["id"]


def test_get_follow_up_trace_returns_where_the_follow_up_went_and_no_handover_text(client):
    from app.services import follow_up_service
    number = _handover_follow_up(client)
    follow_up_service.link(number, "bbb-2")

    body, error = call(client, "get_follow_up_trace", number=number)

    assert error is None and body["follow_up"]["status"] == "done" and body["follow_up"]["number"] == number
    assert body["current_session"]["session_id"] == "bbb-2"
    assert [e["kind"] for e in body["events"]] == ["handover_written", "linked"]
    assert body["events"][0]["handover_file"] == "handover-x.md" and "secret handover text" not in json.dumps(body)
    assert "current session: bbb-2" in body["markdown"]


def test_get_follow_up_trace_equals_the_route_and_records_nothing(client):
    from app.repositories import session_log_store as store
    number = _handover_follow_up(client)

    body, _ = call(client, "get_follow_up_trace", number=number)
    route = client.get(f"/api/follow-ups/{number}/trace", headers={"X-Requested-With": "ledger"}).json()

    assert body == route and len(store.list_events([number])[number]) == 1


def test_get_follow_up_trace_lists_the_linked_issues_without_their_titles(client):
    from app.core.linked_issue import IssueRef
    from app.repositories import linked_issue_store
    from app.repositories.db import connection
    number = _handover_follow_up(client)

    empty, _ = call(client, "get_follow_up_trace", number=number)
    for issue in (12, 3):
        linked_issue_store.add(
            number, IssueRef("github", "github.com", "alice/mock-app", issue), "2026-12-15T02:00:00+00:00"
        )
    with connection.connect_history() as conn:
        conn.execute("UPDATE follow_up_issues SET issue_title = 'mock issue title'")
    body, error = call(client, "get_follow_up_trace", number=number)

    assert empty["follow_up"]["issues"] == []
    assert error is None and [i["number"] for i in body["follow_up"]["issues"]] == [12, 3]
    assert "mock issue title" not in json.dumps(body) and "issue_url" not in json.dumps([empty, body])
    assert "https://github.com/alice/mock-app/issues/3" in body["markdown"]


@pytest.mark.parametrize("asked", [999, 0])
def test_get_follow_up_trace_of_an_unknown_number_is_an_error(client, asked):
    body, error = call(client, "get_follow_up_trace", number=asked)
    assert body is None and error
