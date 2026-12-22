"""The progress report's Summarise missing notes over HTTP, with a fake model: two missing, one fails and
one stays saved, nothing missing, a Working session never included, remote 403, unconfirmed rejected."""

from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.infra.claude_cli import ClaudeRunFailed
from app.repositories import session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import snapshot
from app.services import checkpoint_service, claude_run_service
from test_api_data import TOKEN, _add_session, _client, _remote_client

PATH = "/api/progress-report/summarise-missing"


class FakeCli:
    def __init__(self):
        self.calls = []
        self.fail_on = None

    def ask(self, prompt, model="haiku"):
        self.calls.append(prompt)
        if self.fail_on and self.fail_on in prompt:
            raise ClaudeRunFailed("Claude did not answer.")
        return "A summary."


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    fake = FakeCli()
    monkeypatch.setattr(checkpoint_service, "cli", fake)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    ts = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for sid in ("mock-one", "mock-two", "mock-working"):
        _add_session(isolated_db, write_transcript, sid, "/h/alpha", text=f"topic {sid}", ts=ts)
    snapshot.refresh()
    working = ClaudeSession(
        pid=7, session_id="mock-working", cwd="/h/alpha", name="n", status="busy", kind="interactive",
        entrypoint="cli", version="2", started_at=None, updated_at=datetime.now(timezone.utc),
        status_updated_at=None, raw={}, project="alpha",
    )
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [working], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    return fake


def _run(body=None):
    resp = _client().post(PATH, json={"confirmed": True, **(body or {})})
    claude_run_service.wait(claude_run_service.REPORT_KEY)
    return resp


def test_the_report_payload_lists_the_missing_notes_and_never_a_working_session(world):
    payload = _client().get("/api/progress-report?range=week").json()
    assert payload["missing_notes"]["count"] == 2
    assert set(payload["missing_notes"]["session_ids"]) == {"mock-one", "mock-two"}
    assert payload["run"] is None
    assert world.calls == []


def test_two_missing_are_both_summarised(world):
    resp = _run()
    assert resp.status_code == 202 and resp.json()["run"]["progress"] == {"done": 0, "total": 2, "failed": []}
    state = _client().get(PATH).json()["run"]
    assert state["input_tokens"] == resp.json()["run"]["input_tokens"] > 0
    assert state["state"] == "done" and state["progress"] == {"done": 2, "total": 2, "failed": []}
    for sid in ("mock-one", "mock-two"):
        assert store.list_checkpoints(sid)[0]["state"] == "ok"
    assert store.list_checkpoints("mock-working") == []
    assert _client().get("/api/progress-report?range=week").json()["missing_notes"] == {"count": 0, "session_ids": []}


def test_one_fails_and_the_other_stays_saved_and_retry_failed_takes_the_failed_ids(world):
    world.fail_on = "topic mock-one"
    _run()
    state = _client().get(PATH).json()["run"]
    assert state["state"] == "done" and state["progress"]["done"] == 2
    failed = state["progress"]["failed"]
    assert [(f["session_id"], f["reason"]) for f in failed] == [("mock-one", "Claude did not answer.")]
    assert failed[0]["title"]
    assert store.list_checkpoints("mock-two")[0]["state"] == "ok"
    world.fail_on = None
    _run({"session_ids": [f["session_id"] for f in failed]})
    state = _client().get(PATH).json()["run"]
    assert state["progress"] == {"done": 1, "total": 1, "failed": []}
    assert store.list_checkpoints("mock-one")[0]["state"] == "ok"


def test_every_session_failing_makes_the_run_failed_with_the_reason(world):
    world.fail_on = "topic"
    _run()
    state = _client().get(PATH).json()["run"]
    assert (state["state"], state["error"]) == ("failed", "Claude did not answer.")
    assert len(state["progress"]["failed"]) == 2


def test_nothing_missing_is_409_and_runs_nothing(world):
    _run()
    calls = len(world.calls)
    resp = _client().post(PATH, json={"confirmed": True})
    assert (resp.status_code, resp.json()["detail"]) == (409, "Every finished session already has a summary.")
    assert len(world.calls) == calls


def test_unconfirmed_is_rejected_and_runs_nothing(world):
    for body in ({}, {"confirmed": False}):
        assert _client().post(PATH, json=body).status_code == 422
    assert world.calls == [] and _client().get(PATH).json() == {"run": None}


def test_a_remote_request_is_403_and_runs_nothing(world):
    resp = _remote_client().post(PATH, json={"confirmed": True})
    assert (resp.status_code, resp.json()["detail"]) == (403, "Only on the PC the Ledger runs on.")
    assert _remote_client(csrf=False).post(PATH, json={"confirmed": True}).status_code == 403
    assert world.calls == []


def test_at_most_ten_newest_are_taken_per_press(world, isolated_db, write_transcript):
    ts = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for n in range(11):
        _add_session(isolated_db, write_transcript, f"mock-many{n}", "/h/alpha", text="t", ts=ts)
    snapshot.refresh()
    resp = _run()
    assert resp.json()["run"]["progress"]["total"] == 10
    assert len(world.calls) == 10
