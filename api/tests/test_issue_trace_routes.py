"""The handover issue over HTTP: the writes are local only, the reads write nothing."""

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.repositories import session_log_store as store
from app.repositories.db import snapshot
from app.services import issue_trace_service, session_log_service
from test_api_data import TOKEN, _add_session, _client, _remote_client

CWD = "/h/alpha"


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    recent = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for session_id in ("mock-a", "mock-b"):
        _add_session(isolated_db, write_transcript, session_id, CWD, text="build the parser", ts=recent)
    snapshot.refresh()
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    monkeypatch.setattr(deps, "access_token", TOKEN)
    handover = session_log_service.save_handover("mock-a", "## Goal\nx", "handover-build-mock-a.md", message_count=1)
    return issue_trace_service.create_for_handover("mock-a", handover)["id"]


def test_the_timeline_card_carries_the_issue_the_resume_prompt_and_the_issue_line(world):
    card = next(c for c in _client().get("/api/timeline").json()["cards"] if c["session_id"] == "mock-a")

    assert card["status"] == "handed-over"
    assert card["handover"]["issue"]["id"] == world and card["handover"]["issue_failed"] is False
    assert f"(Ledger issue #{world})" in card["handover"]["resume_prompt"]
    assert card["handover_issue"] == {"id": world, "title": card["handover"]["issue"]["title"], "status": "handed-over", "role": "origin"}


def test_the_sessions_list_rows_carry_the_handover_for_their_actions(world):
    rows = {r["session_id"]: r for r in _client().get("/api/transcripts").json()["items"]}

    assert rows["mock-a"]["handover"]["resume_prompt"] and rows["mock-a"]["handover_issue"]["role"] == "origin"
    assert rows["mock-b"]["handover"] is None and rows["mock-b"]["handover_issue"] is None


def test_the_issues_list_and_the_trace_route_show_where_it_went(world):
    client = _client()
    assert client.post(f"/api/issues/{world}/sessions", json={"session_id": "mock-b"}).status_code == 200

    issue = next(i for i in client.get("/api/issues").json()["issues"] if i["id"] == world)
    body = client.get(f"/api/issues/{world}/trace").json()

    assert issue["status"] == "resumed" and issue["trace"]["current_session"]["session_id"] == "mock-b"
    assert body["markdown"].splitlines()[1] == "status: Resumed"
    assert [i["issue"]["id"] for i in [body]] == [world]
    assert client.get(f"/api/issues?session_id=mock-b").json()["issues"][0]["id"] == world


def test_link_remove_reopen_over_http_and_their_errors(world):
    client = _client()
    assert client.post(f"/api/issues/{world}/sessions", json={"session_id": "mock-gone"}).status_code == 404
    linked = client.post(f"/api/issues/{world}/sessions", json={"session_id": "mock-b"}).json()
    assert client.post(f"/api/issues/{world}/sessions", json={"session_id": "mock-b"}).status_code == 409
    event = linked["trace"]["events"][-1]["id"]
    handover_event = linked["trace"]["events"][0]["id"]
    assert client.delete(f"/api/issues/{world}/events/{handover_event}").status_code == 409
    assert client.delete(f"/api/issues/{world}/events/999").status_code == 404
    assert client.delete(f"/api/issues/{world}/events/{event}").json()["status"] == "handed-over"

    assert client.post(f"/api/issues/{world}/reopen").status_code == 409  # not resolved
    assert client.patch(f"/api/issues/{world}", json={"status": "closed"}).json()["status"] == "closed"
    assert client.post(f"/api/issues/{world}/reopen").json()["status"] == "handed-over"
    assert client.post("/api/issues/999/reopen").status_code == 404
    assert client.get("/api/issues/999/trace").status_code == 404


def test_retry_creating_the_issue_is_idempotent_and_needs_a_handover(world):
    client = _client()
    again = client.post("/api/sessions/mock-a/handover/issue").json()
    assert again["issue"]["id"] == world and len(store.list_issues()) == 1
    assert client.post("/api/sessions/mock-b/handover/issue").status_code == 404

    session_log_service.save_handover("mock-b", "## Goal\ny", "", message_count=1)  # an issue-less handover
    made = client.post("/api/sessions/mock-b/handover/issue").json()
    assert made["issue"]["id"] != world and len(store.list_issues()) == 2


def test_every_write_is_refused_from_another_device_and_a_read_changes_nothing(world):
    remote = _remote_client()
    writes = [
        ("post", f"/api/issues/{world}/sessions", {"json": {"session_id": "mock-b"}}),
        ("delete", f"/api/issues/{world}/events/1", {}),
        ("post", f"/api/issues/{world}/reopen", {}),
        ("post", "/api/sessions/mock-a/handover/issue", {}),
        ("patch", f"/api/issues/{world}", {"json": {"status": "closed"}}),
    ]
    for method, path, kwargs in writes:
        assert getattr(remote, method)(path, **kwargs).status_code == 403, path

    assert remote.get(f"/api/issues/{world}/trace").status_code == 200
    assert remote.get("/api/issues").status_code == 200
    assert len(store.list_events([world])[world]) == 1 and store.get_issue(world)["status"] == "handed-over"


def test_an_older_handover_is_read_by_its_file_name(world):
    session_log_service.save_handover("mock-a", "## Goal\nsecond", "handover-build-mock-a-2.md", message_count=2)
    client = _client()

    latest = client.get("/api/sessions/mock-a/handover").json()
    first = client.get("/api/sessions/mock-a/handover", params={"file": "handover-build-mock-a.md"}).json()

    assert latest["text"].endswith("second") and first["text"].endswith("x")
    assert client.get("/api/sessions/mock-a/handover", params={"file": "nope.md"}).status_code == 404


def test_a_handover_issue_carries_the_resume_prompt_and_the_carriers_folder(world):
    client = _client()
    client.post(f"/api/issues/{world}/sessions", json={"session_id": "mock-b"})

    issue = next(i for i in client.get("/api/issues").json()["issues"] if i["id"] == world)

    assert issue["resume"]["session_id"] == "mock-a" and f"(Ledger issue #{world})" in issue["resume"]["resume_prompt"]
    assert issue["trace"]["current_session"]["folder"] == str(Path(CWD))  # the start folder, as a path
    assert issue["trace"]["current_session"]["folder_exists"] is False  # the mock folder is not on disk
    client.patch(f"/api/issues/{world}", json={"status": "closed"})
    closed = next(i for i in client.get("/api/issues").json()["issues"] if i["id"] == world)
    assert closed["resume"]["resume_prompt"] is None


def test_the_session_card_carries_its_handover_and_issue(world):
    client = _client()

    own = client.get("/api/sessions/mock-a").json()
    other = client.get("/api/sessions/mock-b").json()

    assert f"(Ledger issue #{world})" in own["handover"]["resume_prompt"]
    assert own["handover_issue"]["role"] == "origin" and own["handover_issue"]["id"] == world
    assert other["handover"] is None and other["handover_issue"] is None
