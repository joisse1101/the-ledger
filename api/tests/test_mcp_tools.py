"""The MCP tools over throwaway ~/.claude fixtures, called through `POST /api/mcp`."""

import json

import pytest
from fastapi.testclient import TestClient

from app import deps, main as app_main
from app.repositories.db import snapshot
from app.services import session_service
from app.services.session_service import detail as session_detail
from test_api_data import _add_session, _live_session, _use_live
from test_mcp_endpoint import HEADERS

EXPECTED_TOOLS = {
    "list_projects", "list_sessions", "get_session", "get_overview", "list_live_sessions"
}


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
    assert body == _route(client, "/api/sessions/aaa-1")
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


def test_the_tool_list_is_exactly_the_expected_read_only_tools(client):
    tools = _rpc(client, "tools/list")["tools"]
    assert {t["name"] for t in tools} == EXPECTED_TOOLS
    assert len(tools) == len(EXPECTED_TOOLS)
    for tool in tools:
        assert tool["annotations"]["readOnlyHint"] is True, tool["name"]
        assert tool["description"], tool["name"]


def _stored_state(root):
    return {str(path.relative_to(root)): path.read_bytes() for path in sorted(root.rglob("*")) if path.is_file()}


def test_calling_every_tool_changes_no_state(client, seeded):
    calls = {
        "list_projects": {},
        "list_sessions": {"project": "alpha"},
        "get_session": {"session_id": "aaa-1"},
        "get_overview": {},
        "list_live_sessions": {},
    }
    assert set(calls) == EXPECTED_TOOLS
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
