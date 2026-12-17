"""Drafting, starting a session from and writing a flagged issue, over HTTP with a fake `gh` and a fake session host."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.domain.start_targets import StartTarget
from app.repositories import session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import snapshot
from app.services import issue_service, terminal_service, terminal_target_service
from test_api_data import TOKEN, _add_session, _client, _remote_client

SID = "mock-a"
URL = "https://example.com/acme/app/issues/12"


class FakeGh:
    def __init__(self):
        self.calls = []
        self.url = URL

    def create_issue(self, folder, title, body):
        self.calls.append((folder, title, body))
        return self.url


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch, tmp_path):
    write_config(isolated_db / "claude.json", {})
    folder = tmp_path / "work" / "alpha"
    folder.mkdir(parents=True)
    _add_session(isolated_db, write_transcript, SID, str(folder), text="build the parser",
                 ts=(datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))
    snapshot.refresh()
    session = ClaudeSession(
        pid=7, session_id=SID, cwd=str(folder), name="n", status="idle", kind="interactive", entrypoint="cli",
        version="2", started_at=None, updated_at=datetime.now(timezone.utc), status_updated_at=None, raw={},
        project="alpha",
    )
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [session], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    target = StartTarget("t" * 16, str(folder), "alpha", "project", str(folder), str(folder))
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [target])
    gh = FakeGh()
    monkeypatch.setattr(issue_service, "cli", gh)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return gh, folder, target


def _flag(note="Focus ring is missing."):
    return _client().post("/api/issues", json={"kind": "issue", "title": "Focus ring", "description": note,
                                               "session_id": SID}).json()


def test_draft_is_made_from_the_note_and_the_session(world):
    resp = _client().post("/api/issues/draft", json={"note": "Focus ring is missing. Bad.", "session_id": SID})
    drafted = resp.json()
    assert resp.status_code == 200 and drafted["title"] == "Focus ring is missing"
    assert "(alpha" in drafted["prompt"] and "Focus ring is missing. Bad." in drafted["prompt"]
    assert "## Found in" in drafted["issue_body"]


def test_draft_refuses_an_empty_note_and_an_unknown_session(world):
    assert _client().post("/api/issues/draft", json={"note": " "}).status_code == 422
    assert _client().post("/api/issues/draft", json={"note": "x", "session_id": "mock-nope"}).status_code == 404


def test_write_creates_the_issue_in_the_target_folder_and_marks_it_written(world):
    gh, folder, target = world
    issue = _flag()

    resp = _client().post(f"/api/issues/{issue['id']}/write",
                          json={"target_id": target.id, "title": " Title ", "body": "Body"})

    assert resp.status_code == 200
    assert resp.json()["status"] == "written" and resp.json()["issue_url"] == URL and resp.json()["repo"] == "alpha"
    assert gh.calls == [(str(folder), "Title", "Body")]


def test_write_twice_is_a_conflict_and_calls_gh_once(world):
    gh, _, target = world
    issue = _flag()
    body = {"target_id": target.id, "title": "T"}
    assert _client().post(f"/api/issues/{issue['id']}/write", json=body).status_code == 200
    assert _client().post(f"/api/issues/{issue['id']}/write", json=body).status_code == 409
    assert len(gh.calls) == 1


def test_a_failed_gh_is_a_conflict_and_leaves_the_issue_open(world):
    gh, _, target = world
    gh.url = None
    issue = _flag()
    resp = _client().post(f"/api/issues/{issue['id']}/write", json={"target_id": target.id, "title": "T"})
    assert resp.status_code == 409 and "GitHub CLI" in resp.json()["detail"]
    assert store.get_issue(issue["id"])["status"] == "open"


def test_write_refuses_an_unknown_target_a_path_and_a_blank_title(world):
    issue = _flag()
    url = f"/api/issues/{issue['id']}/write"
    assert _client().post(url, json={"target_id": "nope", "title": "T"}).status_code == 404
    assert _client().post(url, json={"target_id": "x", "title": "T", "path": "C:/x"}).status_code == 422
    assert _client().post(url, json={"target_id": world[2].id, "title": " "}).status_code == 422
    assert _client().post("/api/issues/99/write", json={"target_id": world[2].id, "title": "T"}).status_code == 404


def test_start_session_sends_the_prompt_and_marks_the_issue_started(world):
    _, folder, target = world
    issue = _flag()

    resp = _client().post(f"/api/issues/{issue['id']}/start-session",
                          json={"target_id": target.id, "prompt": "Fix the ring", "cols": 100, "rows": 30})

    assert resp.status_code == 200 and resp.json()["session"]["seeded"] is True
    assert resp.json()["issue"]["status"] == "started" and resp.json()["issue"]["repo"] == "alpha"
    started = deps.terminal_host.started[0]
    assert started["mode"] == "new" and started["target"]["path"] == str(folder)
    sent = json.loads(deps.terminal_host.connections[0].sent[0])
    assert sent == {"type": "send", "text": "Fix the ring"}


def test_listing_links_the_started_session_once_its_claude_id_is_known(world):
    _, _, target = world
    issue = _flag()
    portal = _client().post(f"/api/issues/{issue['id']}/start-session",
                            json={"target_id": target.id, "prompt": "Go"}).json()["session"]["id"]
    before = _client().get("/api/issues").json()["issues"][0]
    assert [s["role"] for s in before["sessions"]] == ["found"]

    deps.terminal_host.sessions[portal]["claude_session_id"] = SID
    after = _client().get("/api/issues").json()["issues"][0]

    assert [s["role"] for s in after["sessions"]] == ["found"]  # the same session already carries it
    assert store.portal_starts() == []


def test_issue_rows_carry_the_title_and_status_of_each_linked_session(world):
    _flag()
    session = _client().get("/api/issues").json()["issues"][0]["sessions"][0]
    assert session["status"] == "your-turn" and session["title"]


def test_start_session_refuses_an_empty_prompt_a_path_and_an_unknown_target(world):
    issue = _flag()
    url = f"/api/issues/{issue['id']}/start-session"
    assert _client().post(url, json={"target_id": world[2].id, "prompt": " "}).status_code == 422
    assert _client().post(url, json={"target_id": world[2].id, "prompt": "x", "path": "C:/x"}).status_code == 422
    assert _client().post(url, json={"target_id": "nope", "prompt": "x"}).status_code == 404
    assert deps.terminal_host.started == []


def test_the_new_routes_refuse_a_remote_device_even_with_a_token(world):
    remote = _remote_client()
    assert remote.post("/api/issues/draft", json={"note": "x"}).status_code == 403
    assert remote.post("/api/issues/1/start-session", json={"target_id": "x", "prompt": "x"}).status_code == 403
    assert remote.post("/api/issues/1/write", json={"target_id": "x", "title": "x"}).status_code == 403
    no_csrf = _remote_client(csrf=False)
    assert no_csrf.post("/api/issues/1/write", json={"target_id": "x", "title": "x"}).status_code == 403
