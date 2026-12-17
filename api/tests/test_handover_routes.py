"""Retry a handover and resume from one, over HTTP, with a fake model and a fake session host."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.domain.start_targets import StartTarget
from app.infra.claude_cli import ClaudeRunFailed
from app.repositories import claude_transcripts, session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import snapshot
from app.services import handover_service, terminal_service, terminal_target_service
from test_api_data import TOKEN, _add_session, _client, _remote_client

SID = "mock-a"
ANSWER = "## Goal\nShip it\n\n## Next step\nRun tests"


class FakeCli:
    def __init__(self):
        self.error = None

    def ask(self, prompt, model="haiku"):
        if self.error:
            raise self.error
        return ANSWER


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch, tmp_path):
    write_config(isolated_db / "claude.json", {})
    folder = tmp_path / "work" / "alpha"
    folder.mkdir(parents=True)
    _add_session(isolated_db, write_transcript, SID, str(folder), text="build the parser",
                 ts=(datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))
    snapshot.refresh()
    fake = FakeCli()
    monkeypatch.setattr(handover_service, "cli", fake)
    session = ClaudeSession(
        pid=7, session_id=SID, cwd=str(folder), name="n", status="idle", kind="interactive", entrypoint="cli",
        version="2", started_at=None, updated_at=datetime.now(timezone.utc) - timedelta(minutes=30),
        status_updated_at=None, raw={}, project="alpha",
    )
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [session], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    target = StartTarget("t" * 16, str(folder), "alpha", "project", str(folder), str(folder))
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [target])
    monkeypatch.setattr(terminal_service, "_recorded_folder", lambda session_id: str(folder))
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return fake, folder


def test_retry_writes_a_handover_and_the_card_becomes_handed_over(world, isolated_db):
    resp = _client().post(f"/api/sessions/{SID}/handover/retry")
    assert resp.status_code == 200 and resp.json()["text"] == ANSWER
    card = next(c for c in _client().get("/api/timeline").json()["cards"] if c["session_id"] == SID)
    assert card["handover"] is not None and card["handover_failure"] is None


def test_a_failed_retry_is_409_and_the_card_shows_the_failure(world):
    fake, _ = world
    fake.error = ClaudeRunFailed("Sign in to Claude Code, then Retry.")
    resp = _client().post(f"/api/sessions/{SID}/handover/retry")
    assert resp.status_code == 409 and "Sign in" in resp.json()["detail"]
    card = next(c for c in _client().get("/api/timeline").json()["cards"] if c["session_id"] == SID)
    assert card["status"] == "your-turn" and card["handover_failure"]["error"].startswith("Sign in")


def test_retry_and_resume_are_local_only(world):
    remote = _remote_client()
    assert remote.post(f"/api/sessions/{SID}/handover/retry").status_code == 403
    assert remote.post(f"/api/sessions/{SID}/resume-from-handover", json={}).status_code == 403
    no_csrf = _remote_client(csrf=False)
    assert no_csrf.post(f"/api/sessions/{SID}/resume-from-handover", json={}).status_code == 403


def test_resume_from_handover_needs_a_handover(world):
    assert _client().post(f"/api/sessions/{SID}/resume-from-handover", json={}).status_code == 404


def test_resume_from_handover_starts_a_fresh_session_in_the_same_folder_and_sends_the_handover(world):
    _, folder = world
    store.add_handover(SID, datetime.now(timezone.utc).isoformat(), "h.md", ANSWER)

    resp = _client().post(f"/api/sessions/{SID}/resume-from-handover", json={"cols": 100, "rows": 30})

    assert resp.status_code == 200 and resp.json()["seeded"] is True
    started = deps.terminal_host.started[0]
    assert started["mode"] == "new" and started["resume_id"] is None
    assert started["target"]["path"] == str(folder) and started["target"]["guard_root"] == str(folder)
    sent = json.loads(deps.terminal_host.connections[0].sent[0])
    assert sent["type"] == "send" and ANSWER in sent["text"] and "Next step" in sent["text"]
    assert deps.terminal_host.connections[0].closed


def test_resume_from_handover_refuses_a_folder_that_is_no_longer_a_target(world, monkeypatch):
    store.add_handover(SID, datetime.now(timezone.utc).isoformat(), "", ANSWER)
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [])
    assert _client().post(f"/api/sessions/{SID}/resume-from-handover", json={}).status_code == 403
    assert deps.terminal_host.started == []


def test_resume_from_handover_refuses_a_missing_folder_and_a_path_in_the_body(world, tmp_path, monkeypatch):
    store.add_handover(SID, datetime.now(timezone.utc).isoformat(), "", ANSWER)
    assert _client().post(f"/api/sessions/{SID}/resume-from-handover", json={"path": "C:/x"}).status_code == 422
    gone = tmp_path / "gone"
    monkeypatch.setattr(terminal_service, "_recorded_folder", lambda s: str(gone))
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [
        StartTarget("g" * 16, str(gone), "g", "project", str(gone), str(gone))])
    assert _client().post(f"/api/sessions/{SID}/resume-from-handover", json={}).status_code == 422


def test_a_session_that_could_not_be_seeded_still_starts(world, monkeypatch):
    store.add_handover(SID, datetime.now(timezone.utc).isoformat(), "", ANSWER)

    async def refuse(portal_id):
        raise terminal_service.TerminalHostError("no")

    monkeypatch.setattr(deps.terminal_host, "attach", refuse)
    resp = _client().post(f"/api/sessions/{SID}/resume-from-handover", json={})
    assert resp.status_code == 200 and resp.json()["seeded"] is False
