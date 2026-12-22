"""The estimate routes of the Claude actions, over HTTP with a fake model: none of them calls `claude`."""

from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.repositories import session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import paths, snapshot
from app.services import checkpoint_service, handover_service
from test_api_data import TOKEN, _add_session, _client, _remote_client


class FakeCli:
    def __init__(self):
        self.calls = []

    def ask(self, prompt, model="haiku"):
        self.calls.append((prompt, model))
        return "answer"


def _session(session_id, status):
    return ClaudeSession(
        pid=7, session_id=session_id, cwd="/h/alpha", name="n", status=status, kind="interactive",
        entrypoint="cli", version="2", started_at=None, updated_at=datetime.now(timezone.utc),
        status_updated_at=None, raw={}, project="alpha",
    )


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    fake = FakeCli()
    monkeypatch.setattr(checkpoint_service, "cli", fake)
    monkeypatch.setattr(handover_service, "cli", fake)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    ts = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    live = []
    for sid in ("mock-ended", "mock-working", "mock-waiting", "mock-turn"):
        _add_session(isolated_db, write_transcript, sid, "/h/alpha", text=f"work on {sid}", ts=ts)
    snapshot.refresh()
    live[:] = [_session("mock-working", "busy"), _session("mock-waiting", "waiting"), _session("mock-turn", "idle")]
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: list(live), live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    return fake


@pytest.mark.parametrize("action", ["checkpoints", "handover"])
def test_an_estimate_for_an_allowed_session_is_worked_out_without_claude(world, action):
    for sid in ("mock-ended", "mock-turn"):
        resp = _client().post(f"/api/sessions/{sid}/{action}/estimate")
        body = resp.json()
        assert resp.status_code == 200
        assert body["input_tokens"] > 0 and body["nothing_new"] is False
        assert body["model"] == ("haiku" if action == "checkpoints" else "sonnet")
        assert body["reply_cap_tokens"] == (300 if action == "checkpoints" else 2000)
    assert world.calls == []


@pytest.mark.parametrize("action", ["checkpoints", "handover"])
def test_a_busy_session_is_409_with_the_reason(world, action):
    working = _client().post(f"/api/sessions/mock-working/{action}/estimate")
    waiting = _client().post(f"/api/sessions/mock-waiting/{action}/estimate")
    assert (working.status_code, working.json()["detail"]) == (409, "A turn is running. Wait until it ends.")
    assert (waiting.status_code, waiting.json()["detail"]) == (409, "Answer the question first.")
    assert world.calls == []


@pytest.mark.parametrize("path", [
    "/api/sessions/mock-ended/checkpoints/estimate",
    "/api/sessions/mock-ended/handover/estimate",
    "/api/progress-report/summarise-missing/estimate",
])
def test_a_remote_request_is_403_with_the_pc_only_text_and_no_claude_call(world, path):
    resp = _remote_client().post(path, json={})
    assert resp.status_code == 403 and resp.json()["detail"] == "Only on the PC the Ledger runs on."
    assert _remote_client(csrf=False).post(path, json={}).status_code == 403
    assert world.calls == []


@pytest.mark.parametrize("path", ["checkpoints/estimate", "handover/estimate"])
def test_an_unknown_session_is_404(world, path):
    assert _client().post(f"/api/sessions/mock-nope/{path}").status_code == 404


def test_an_unreadable_transcript_is_an_estimate_failure(world, monkeypatch):
    monkeypatch.setattr(
        checkpoint_service, "new_text",
        lambda path, cursor, strict=False: (_ for _ in ()).throw(OSError("gone")),
    )
    for action in ("checkpoints", "handover"):
        resp = _client().post(f"/api/sessions/mock-ended/{action}/estimate")
        assert resp.status_code == 500
        assert resp.json() == {"error": "estimate_failed", "message": "The transcript could not be read."}


def test_the_checkpoint_estimate_says_nothing_new_after_a_summary(world):
    store.add_checkpoint("mock-ended", "2024-01-01T00:00:00+00:00", "s", "ledger", "ok", 1, "")
    body = _client().post("/api/sessions/mock-ended/checkpoints/estimate").json()
    assert body["nothing_new"] is True and body["input_tokens"] == 0


def test_the_report_estimate_sums_finished_sessions_without_a_summary(world):
    store.add_checkpoint("mock-turn", "2024-01-01T00:00:00+00:00", "s", "ledger", "ok", 1, "")
    resp = _client().post("/api/progress-report/summarise-missing/estimate", json={"range": "week"})
    body = resp.json()
    # Only mock-ended is finished and unsummarised: Working, Needs you and Your turn never count.
    assert resp.status_code == 200
    assert (body["sessions"], body["total_missing"], body["model"], body["reply_cap_tokens"]) == (1, 1, "haiku", 300)
    single = _client().post("/api/sessions/mock-ended/checkpoints/estimate").json()["input_tokens"]
    assert body["input_tokens"] == single and body["nothing_new"] is False
    assert world.calls == []


def test_the_report_estimate_with_nothing_missing_and_a_session_id_filter(world):
    store.add_checkpoint("mock-ended", "2024-01-01T00:00:00+00:00", "s", "ledger", "ok", 1, "")
    body = _client().post("/api/progress-report/summarise-missing/estimate", json={}).json()
    assert (body["sessions"], body["total_missing"], body["nothing_new"]) == (0, 0, True)
    narrowed = _client().post(
        "/api/progress-report/summarise-missing/estimate", json={"session_ids": ["mock-other"]}
    ).json()
    assert narrowed["sessions"] == 0


def test_the_report_estimate_takes_the_ten_newest_and_says_how_many_remain(world, isolated_db, write_transcript):
    ts = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for n in range(12):
        _add_session(isolated_db, write_transcript, f"mock-many{n}", "/h/alpha", text="t", ts=ts)
    snapshot.refresh()
    body = _client().post("/api/progress-report/summarise-missing/estimate", json={}).json()
    assert (body["sessions"], body["total_missing"], body["reply_cap_tokens"]) == (10, 13, 3000)


def test_the_timeline_card_carries_the_claude_field(world):
    cards = {c["session_id"]: c for c in _client().get("/api/timeline").json()["cards"]}
    assert cards["mock-working"]["claude"]["write_handover"]["reason"] == "A turn is running. Wait until it ends."
    assert cards["mock-waiting"]["claude"]["summarise"]["reason"] == "Answer the question first."
    assert cards["mock-turn"]["claude"]["summarise"]["enabled"] is True
    assert cards["mock-ended"]["claude"]["run"] is None
    store.add_handover("mock-ended", "2024-01-01T00:00:00+00:00", "", "text")
    again = {c["session_id"]: c for c in _client().get("/api/timeline").json()["cards"]}["mock-ended"]
    assert again["status"] == "handed-over" and again["claude"]["write_handover"]["again"] is True
