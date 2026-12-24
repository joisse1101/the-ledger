"""The Timeline and session-log routes over throwaway ~/.claude fixtures."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import main as app_main
from app.repositories import checkpoint_flag_store, message_flag_store, session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import snapshot
from app.services import follow_up_service, session_log_service, session_service, transcript_service
from test_api_data import _add_session, _client, _use_live, TOKEN

from app import deps


def _stamp(**delta):
    return (datetime.now(timezone.utc) - timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _live(session_id, cwd, status):
    return ClaudeSession(
        pid=7, session_id=session_id, cwd=cwd, name="n", status=status, kind="interactive", entrypoint="cli",
        version="2", started_at=None, updated_at=None, status_updated_at=None, raw={}, project="alpha",
    )


@pytest.fixture
def log(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    _add_session(isolated_db, write_transcript, "mock-a", "/h/alpha", text="build the thing", ts=_stamp(hours=1))
    _add_session(isolated_db, write_transcript, "mock-b", "/h/alpha", text="second", ts=_stamp(days=3))
    _add_session(isolated_db, write_transcript, "mock-c", "/h/beta", text="third", ts=_stamp(hours=2))
    _add_session(isolated_db, write_transcript, "mock-old", "/h/beta", text="ancient", ts="2020-02-10T10:00:00Z")
    snapshot.refresh()
    _use_live(monkeypatch, [_live("mock-a", "/h/alpha", "busy"), _live("mock-c", "/h/beta", "idle")])
    return _client()


def _ids(response):
    assert response.status_code == 200, response.text
    return [card["session_id"] for card in response.json()["cards"]]


def test_default_week_newest_first_with_status(log):
    response = log.get("/api/timeline")
    assert _ids(response) == ["mock-a", "mock-c", "mock-b"]
    by_id = {c["session_id"]: c for c in response.json()["cards"]}
    assert by_id["mock-a"]["status"] == "working" and by_id["mock-a"]["why"] == "build the thing"
    assert by_id["mock-c"]["status"] == "your-turn" and by_id["mock-b"]["status"] == "ended"
    assert response.json()["range"] == "week"


def test_range_and_months_filters(log):
    assert _ids(log.get("/api/timeline?range=day")) == ["mock-a", "mock-c"]
    assert _ids(log.get("/api/timeline?months=2020-02&range=day")) == ["mock-old"]


def test_project_filter(log):
    assert _ids(log.get("/api/timeline?project=beta")) == ["mock-c"]
    assert set(_ids(log.get("/api/timeline?project=alpha&project=beta"))) == {"mock-a", "mock-c", "mock-b"}


def test_card_carries_checkpoint_flag_and_handover(log):
    log.post("/api/sessions/mock-a/checkpoints", json={"summary": "one"})
    log.post("/api/sessions/mock-a/checkpoints", json={"summary": "two"})
    flagged = log.post("/api/follow-ups", json={"session_id": "mock-a", "kind": "fix-later", "title": "Bug"}).json()
    log.post("/api/sessions/mock-c/handover", json={"text": "goal: x", "pointer": "/m/h.md"})
    cards = {c["session_id"]: c for c in log.get("/api/timeline").json()["cards"]}
    assert cards["mock-a"]["latest_checkpoint"]["summary"] == "two"
    assert cards["mock-a"]["checkpoint_count"] == 2 and cards["mock-a"]["flag_count"] == 1
    assert cards["mock-c"]["status"] == "handed-over" and cards["mock-c"]["handover"]["pointer"] == "/m/h.md"
    log.post(f"/api/follow-ups/{flagged['follow_up']['id']}/done")
    cards = {c["session_id"]: c for c in log.get("/api/timeline").json()["cards"]}
    assert cards["mock-a"]["flag_count"] == 0


def test_status_and_flagged_filters_and_counts(log):
    log.post("/api/follow-ups", json={"session_id": "mock-b", "kind": "bookmark"})
    assert _ids(log.get("/api/timeline?status=ended")) == ["mock-b"]
    assert _ids(log.get("/api/timeline?status=completed")) == ["mock-b"]
    assert _ids(log.get("/api/timeline?status=ongoing")) == ["mock-a", "mock-c"]
    assert _ids(log.get("/api/timeline?status=ended&flagged_only=true")) == ["mock-b"]
    assert _ids(log.get("/api/timeline?status=ongoing&flagged_only=true")) == []
    counts = log.get("/api/timeline?status=ongoing").json()["counts"]
    assert counts["ended"] == 1 and counts["working"] == 1 and counts["your-turn"] == 1
    assert "unknown" not in counts


def _flag_message(session_id, index=0, kind="bookmark", title="Saved words", at="2024-01-01T10:00:00+00:00"):
    follow_up, _ = message_flag_store.create_flag(
        message_flag_store.NewMessageFlag(
            session_id=session_id, entry_uuid=f"mock-u{index}", block_position=0, message_index=index,
            role="user", kind="text", message_at=None, excerpt="saved words",
        ),
        store.NewFollowUp(kind, title),
        at,
    )
    return follow_up


def _list_transcripts_flagged_only():
    page = transcript_service.list_transcripts(
        "", [], [], [], [], "session_id", False, 50, 0, flagged_only=True
    )
    return {t.session_id for t in page.page.items}


def test_flagged_only_keeps_a_session_whose_only_flag_is_a_bookmarked_message(log):
    _flag_message("mock-b")
    timeline = session_log_service.get_timeline(status="all", flagged_only=True)
    assert [c["session_id"] for c in timeline["cards"]] == ["mock-b"]
    assert timeline["cards"][0]["flag_count"] == 1
    assert _list_transcripts_flagged_only() == {"mock-b"}
    assert _ids(log.get("/api/timeline?flagged_only=true")) == ["mock-b"]


def test_each_flagged_message_counts_once_on_the_card(log):
    _flag_message("mock-a")
    _flag_message("mock-a", 9, kind="fix-later")
    cards = {c["session_id"]: c for c in session_log_service.get_timeline()["cards"]}
    assert cards["mock-a"]["flag_count"] == 2


def test_a_done_follow_up_leaves_its_message_flag_counted_and_the_session_flagged_only(log):
    follow_up = _flag_message("mock-b", 1, kind="fix-later")
    follow_up_service.mark_done(follow_up["id"])
    timeline = session_log_service.get_timeline(status="all", flagged_only=True)
    assert [(c["session_id"], c["flag_count"]) for c in timeline["cards"]] == [("mock-b", 1)]
    assert _list_transcripts_flagged_only() == {"mock-b"}


def test_deleting_a_session_keeps_its_message_flags_and_their_text(log):
    _flag_message("mock-b")
    session_service.delete_session("mock-b")
    kept = message_flag_store.list_flags("mock-b")
    assert [f["excerpt"] for f in kept] == ["saved words"]
    assert "mock-b" not in [c["session_id"] for c in session_log_service.get_timeline()["cards"]]


def test_timeline_status_counts_ignore_the_status_filter(log):
    body = log.get("/api/timeline?status=ended").json()
    assert body["status_counts"] == {"all": 3, "ongoing": 2, "ended": 1, "handed-over": 0}


def test_a_session_without_a_process_is_handed_over_while_its_handover_exists(log):
    log.post("/api/sessions/mock-b/handover", json={"text": "goal: x"})
    cards = {c["session_id"]: c for c in log.get("/api/timeline").json()["cards"]}
    assert cards["mock-b"]["status"] == "handed-over" and cards["mock-b"]["status_label"] == "Handed over"
    assert _ids(log.get("/api/timeline?status=ended")) == []
    assert _ids(log.get("/api/timeline?status=handed-over")) == ["mock-b"]


@pytest.mark.parametrize("query", ["range=year", "months=2024-13", "status=done"])
def test_bad_filters_are_422(log, query):
    assert log.get(f"/api/timeline?{query}").status_code == 422


def test_checkpoint_routes_and_validation(log):
    ok = log.post("/api/sessions/mock-a/checkpoints", json={"summary": " did it "}).json()
    assert ok["summary"] == "did it" and ok["state"] == "ok" and ok["source"] == "ledger"
    failed = log.post("/api/sessions/mock-a/checkpoints", json={"state": "failed", "error": "timeout"})
    assert failed.status_code == 200 and failed.json()["error"] == "timeout"
    assert [c["id"] for c in log.get("/api/sessions/mock-a/checkpoints").json()["checkpoints"]] == [2, 1]
    assert log.post("/api/sessions/mock-a/checkpoints", json={"summary": " "}).status_code == 422
    assert log.post("/api/sessions/mock-a/checkpoints", json={"summary": "x", "source": "bot"}).status_code == 422
    assert log.post("/api/sessions/mock-nope/checkpoints", json={"summary": "x"}).status_code == 404
    assert log.get("/api/sessions/mock-nope/checkpoints").status_code == 404


def test_handover_routes(log):
    assert log.get("/api/sessions/mock-a/handover").status_code == 404
    log.post("/api/sessions/mock-a/handover", json={"text": "old"})
    log.post("/api/sessions/mock-a/handover", json={"text": "new", "pointer": "/m/n.md"})
    assert log.get("/api/sessions/mock-a/handover").json()["text"] == "new"
    assert log.post("/api/sessions/mock-a/handover", json={"text": "  "}).status_code == 422


def test_writes_refuse_a_remote_device_even_with_a_token(log, monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    remote = TestClient(
        app_main.app, base_url="http://192.168.1.5", client=("192.168.1.9", 50000),
        headers={"Authorization": f"Bearer {TOKEN}", "X-Requested-With": "ledger"},
    )
    assert remote.post("/api/sessions/mock-a/checkpoints", json={"summary": "x"}).status_code == 403
    assert remote.post("/api/sessions/mock-a/handover", json={"text": "x"}).status_code == 403
    assert remote.post("/api/follow-ups", json={"session_id": "mock-a", "kind": "bookmark"}).status_code == 403
    assert remote.post("/api/follow-ups/1/link", json={"session_id": "mock-a"}).status_code == 403
    assert remote.post("/api/follow-ups/1/reopen").status_code == 403
    assert remote.get("/api/timeline").status_code == 200
    assert log.get("/api/follow-ups").json()["follow_ups"] == []
    assert log.get("/api/sessions/mock-a/checkpoints").json()["checkpoints"] == []


def test_service_functions_are_callable_without_http(log):
    checkpoint = session_log_service.add_checkpoint("mock-a", "svc", source="session")
    assert checkpoint["source"] == "session"
    assert session_log_service.get_timeline(range_name="day")["cards"]


# ---------------------------------------------------------------- /api/transcripts with the Timeline filters


def _rows(response):
    assert response.status_code == 200, response.text
    return {item["session_id"]: item for item in response.json()["items"]}


def test_transcript_rows_carry_the_typed_status(log):
    rows = _rows(log.get("/api/transcripts"))
    assert rows["mock-a"]["status"] == "working" and rows["mock-a"]["status_label"] == "Working"
    assert rows["mock-c"]["status"] == "your-turn"
    assert rows["mock-old"]["status"] == "ended" and rows["mock-old"]["quiet_minutes"] is None


def test_transcripts_without_filters_keep_old_sessions(log):
    assert set(_rows(log.get("/api/transcripts"))) == {"mock-a", "mock-b", "mock-c", "mock-old"}


def test_transcripts_range_and_months_match_the_timeline(log):
    assert set(_rows(log.get("/api/transcripts?range=day"))) == {"mock-a", "mock-c"}
    assert set(_rows(log.get("/api/transcripts?months=2020-02"))) == {"mock-old"}


def test_transcripts_status_filter(log):
    assert set(_rows(log.get("/api/transcripts?status=ongoing"))) == {"mock-a", "mock-c"}
    assert set(_rows(log.get("/api/transcripts?status=ended"))) == {"mock-b", "mock-old"}
    assert set(_rows(log.get("/api/transcripts?status=completed"))) == {"mock-b", "mock-old"}
    assert _rows(log.get("/api/transcripts?status=handed-over")) == {}


def test_transcripts_count_each_status_option_ignoring_the_status_filter(log):
    expected = {"all": 4, "ongoing": 2, "ended": 2, "handed-over": 0}
    assert log.get("/api/transcripts?status=ended").json()["status_counts"] == expected
    assert log.get("/api/transcripts").json()["status_counts"] == expected


def test_transcript_counts_respect_the_other_filters(log):
    body = log.get("/api/transcripts?project=alpha&status=ongoing").json()
    assert body["status_counts"] == {"all": 2, "ongoing": 1, "ended": 1, "handed-over": 0}
    assert set(_rows(log.get("/api/transcripts?project=alpha&status=ongoing"))) == {"mock-a"}


def test_transcripts_flagged_only_lists_sessions_with_an_open_flag(log):
    assert _rows(log.get("/api/transcripts?flagged_only=true")) == {}
    follow_up_service.flag_session("mock-b", "fix-later", title="A flaw")
    assert set(_rows(log.get("/api/transcripts?flagged_only=true"))) == {"mock-b"}


def test_transcripts_refuse_a_bad_range_or_status(log):
    assert log.get("/api/transcripts?range=year").status_code == 422
    assert log.get("/api/transcripts?status=bogus").status_code == 422


# --- summarise (a confirmed run) ----------------------------------------------------------------------

def _fake_summary_cli(monkeypatch, answer="Run summary."):
    from app.services import checkpoint_service

    class Fake:
        calls = 0

        def ask(self, prompt, model="haiku"):
            Fake.calls += 1
            return answer

    monkeypatch.setattr(checkpoint_service, "cli", Fake())
    return Fake


def test_summarise_answers_202_runs_in_the_background_and_is_local_only(log, monkeypatch):
    from app.services import claude_run_service

    fake = _fake_summary_cli(monkeypatch)
    body = {"confirmed": True}
    response = log.post("/api/sessions/mock-c/checkpoints/summarise", json=body)
    assert response.status_code == 202 and response.json()["run"]["action"] == "summarise"
    assert response.json()["run"]["input_tokens"] > 0
    claude_run_service.wait("mock-c")
    run = claude_run_service.get("mock-c")
    assert run["input_tokens"] == response.json()["run"]["input_tokens"]
    assert (run["state"], run["model"], run["result"]["checkpoint"]["summary"]) == ("done", "haiku", "Run summary.")
    # Nothing new now: the run fails with that reason and no model call is made.
    calls = fake.calls
    assert log.post("/api/sessions/mock-c/checkpoints/summarise", json=body).status_code == 202
    claude_run_service.wait("mock-c")
    assert claude_run_service.get("mock-c")["error"] == "Nothing new to summarise" and fake.calls == calls
    assert log.post("/api/sessions/nope/checkpoints/summarise", json=body).status_code == 404
    busy = log.post("/api/sessions/mock-a/checkpoints/summarise", json=body)
    assert (busy.status_code, busy.json()["detail"]) == (409, "A turn is running. Wait until it ends.")


def test_summarise_without_confirmation_is_refused_and_runs_nothing(log, monkeypatch):
    fake = _fake_summary_cli(monkeypatch)
    for body in (None, {}, {"confirmed": False}):
        response = log.post("/api/sessions/mock-c/checkpoints/summarise", **({} if body is None else {"json": body}))
        assert response.status_code == 422
    assert fake.calls == 0


def test_a_failed_summary_saves_a_failed_checkpoint_and_shows_the_reason(log, monkeypatch):
    from app.infra.claude_cli import ClaudeRunFailed
    from app.services import checkpoint_service, claude_run_service

    class Down:
        def ask(self, prompt, model="haiku"):
            raise ClaudeRunFailed("Claude did not answer.")

    monkeypatch.setattr(checkpoint_service, "cli", Down())
    log.post("/api/sessions/mock-c/checkpoints/summarise", json={"confirmed": True})
    claude_run_service.wait("mock-c")
    assert (claude_run_service.get("mock-c")["state"], claude_run_service.get("mock-c")["error"]) == ("failed", "Claude did not answer.")
    assert log.get("/api/sessions/mock-c/checkpoints").json()["checkpoints"][0]["state"] == "failed"


def test_summarise_from_a_remote_device_is_refused(log, monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    from test_api_data import _remote_client

    fake = _fake_summary_cli(monkeypatch)
    response = _remote_client().post("/api/sessions/mock-c/checkpoints/summarise", json={"confirmed": True})
    assert (response.status_code, response.json()["detail"]) == (403, "Only on the PC the Ledger runs on.")
    assert fake.calls == 0


def test_the_old_checkpoint_retry_route_is_gone(log):
    assert log.post("/api/sessions/mock-c/checkpoints/retry").status_code in (404, 405)


def test_every_session_payload_carries_the_flag_count_and_flagged_only_agrees(log):
    _flag_message("mock-b")
    checkpoint_flag_store.create_flag(
        checkpoint_flag_store.NewCheckpointFlag("mock-b", 1, "2024-01-01T10:00:00+00:00", "row"),
        store.NewFollowUp("fix-later", "A row"), "2024-01-01T10:00:00+00:00",
    )

    def counts(query):
        rows = log.get(f"/api/transcripts{query}").json()["items"]
        cards = log.get(f"/api/timeline{query}").json()["cards"]
        report = log.get(f"/api/progress-report?include_ongoing=true{query.replace('?', '&')}").json()
        lines = [i for p in report["projects"] for i in (*p["completed"], *p["ongoing"])]
        return [{i["session_id"]: i["flag_count"] for i in items} for items in (rows, cards, lines)]

    for found in counts(""):
        assert (found["mock-a"], found["mock-b"]) == (0, 2)
    assert counts("?flagged_only=true") == [{"mock-b": 2}] * 3
    assert log.get("/api/sessions/mock-a").json()["flag_count"] == 0
    assert log.get("/api/sessions/mock-b").json()["flag_count"] == 2
    assert "latest_follow_up" not in log.get("/api/timeline").json()["cards"][0]


@pytest.mark.parametrize("attempts, latest, last", [
    (["ok", "failed"], 1, 0),
    (["failed"], 0, None),
    (["failed", "ok"], 1, 1),
    ([], None, None),
])
def test_a_card_keeps_the_last_summary_that_worked_beside_the_newest_attempt(log, attempts, latest, last):
    saved = [
        store.add_checkpoint(
            "mock-b", f"2024-01-0{n + 1}T10:00:00+00:00", "words" if state == "ok" else "", "ledger", state,
            None, "" if state == "ok" else "Claude did not answer.",
        )["id"]
        for n, state in enumerate(attempts)
    ]

    card = next(c for c in log.get("/api/timeline").json()["cards"] if c["session_id"] == "mock-b")

    assert (card["latest_checkpoint"] or {}).get("id") == (None if latest is None else saved[latest])
    assert (card["last_summary"] or {}).get("id") == (None if last is None else saved[last])
    if last is not None:
        assert card["last_summary"]["state"] == "ok" and "error" not in card["last_summary"]
        assert set(card["last_summary"]) == {"id", "created_at", "summary", "state", "source"}
