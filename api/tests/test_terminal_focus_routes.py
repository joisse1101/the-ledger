"""POST /api/sessions/{id}/focus-terminal with the window call mocked: nothing here touches a window."""

import json
from datetime import datetime

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.infra import window_focus
from app.repositories import session_terminals
from app.repositories.claude_sessions import ClaudeSession
from test_api_data import TOKEN, _client, _remote_client


def _session(session_id="mock-live", cwd="C:\\work\\alpha"):
    return ClaudeSession(
        pid=7, session_id=session_id, cwd=cwd, name="n", status="busy", kind="interactive", entrypoint="cli",
        version="2", started_at=datetime(2024, 1, 1, 9), updated_at=None, status_updated_at=None, raw={}, project="alpha",
    )


@pytest.fixture
def focus(monkeypatch, tmp_path):
    """A live session with a recorded VS Code chain; `calls` collects every window request."""
    links = tmp_path / "session-terminals.jsonl"
    chain = [{"pid": 10, "name": "pwsh.exe", "start": "2026-01-01T10:00:00.000Z"},
             {"pid": 20, "name": "Code.exe", "start": "2026-01-01T09:00:00.000Z"}]
    links.write_text(json.dumps({"session": "mock-live", "cwd": "C:\\work\\alpha", "chain": chain, "vscode_pid": 0}) + "\n", encoding="utf-8")
    monkeypatch.setattr(deps, "live", LiveSnapshot(load_sessions=lambda: [_session()], live_context=lambda i, c: None))
    monkeypatch.setattr(session_terminals.paths, "session_terminals_path", lambda: links)
    calls = []
    result = {"value": window_focus.FocusResult.FOCUSED}

    def fake_focus(pid, started, title_hint):
        calls.append((pid, started, title_hint))
        return result["value"]

    monkeypatch.setattr(window_focus, "focus_window", fake_focus)
    return calls, result, links


def test_focuses_the_topmost_vscode_window_with_the_folder_name_as_hint(focus):
    calls, _, _ = focus

    response = _client().post("/api/sessions/mock-live/focus-terminal")

    assert response.status_code == 200 and response.json() == {"focused": "mock-live"}
    assert calls == [(20, "2026-01-01T09:00:00.000Z", "alpha")]


@pytest.mark.parametrize("outcome", [window_focus.FocusResult.PROCESS_GONE, window_focus.FocusResult.NO_WINDOW])
def test_a_failed_focus_is_409_with_the_reason(focus, outcome):
    _, result, _ = focus
    result["value"] = outcome

    response = _client().post("/api/sessions/mock-live/focus-terminal")

    assert response.status_code == 409
    assert response.json()["state"] == "no_terminal" and response.json()["reason"] == outcome.value


def test_no_recorded_link_is_409_no_link_and_touches_no_window(focus):
    calls, _, links = focus
    links.unlink()

    response = _client().post("/api/sessions/mock-live/focus-terminal")

    assert response.status_code == 409 and response.json()["reason"] == "no_link"
    assert calls == []


def test_a_session_that_is_not_live_is_404(focus):
    calls, _, _ = focus

    assert _client().post("/api/sessions/mock-gone/focus-terminal").status_code == 404
    assert calls == []


def test_a_remote_device_with_the_token_is_403_and_touches_no_window(focus, monkeypatch):
    calls, _, _ = focus
    monkeypatch.setattr(deps, "access_token", TOKEN)

    assert _remote_client().post("/api/sessions/mock-live/focus-terminal").status_code == 403
    assert calls == []


def test_the_csrf_header_is_required(focus):
    calls, _, _ = focus
    client = _client()
    client.headers.pop("X-Requested-With")

    assert client.post("/api/sessions/mock-live/focus-terminal").status_code == 403
    assert calls == []
