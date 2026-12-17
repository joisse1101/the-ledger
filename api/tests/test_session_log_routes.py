"""The Timeline and session-log routes over throwaway ~/.claude fixtures."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import main as app_main
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import snapshot
from app.services import session_log_service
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
    issue = log.post("/api/issues", json={"kind": "issue", "title": "Bug", "session_id": "mock-a"}).json()
    log.post("/api/sessions/mock-c/handover", json={"text": "goal: x", "pointer": "/m/h.md"})
    cards = {c["session_id"]: c for c in log.get("/api/timeline").json()["cards"]}
    assert cards["mock-a"]["latest_checkpoint"]["summary"] == "two"
    assert cards["mock-a"]["checkpoint_count"] == 2 and cards["mock-a"]["flag_count"] == 1
    assert cards["mock-c"]["status"] == "handed-over" and cards["mock-c"]["handover"]["pointer"] == "/m/h.md"
    log.patch(f"/api/issues/{issue['id']}", json={"status": "closed"})
    cards = {c["session_id"]: c for c in log.get("/api/timeline").json()["cards"]}
    assert cards["mock-a"]["flag_count"] == 0


def test_status_and_flagged_filters_and_counts(log):
    log.post("/api/issues", json={"kind": "bookmark", "title": "B", "session_id": "mock-b"})
    assert _ids(log.get("/api/timeline?status=completed")) == ["mock-b"]
    assert _ids(log.get("/api/timeline?status=ongoing")) == ["mock-a", "mock-c"]
    assert _ids(log.get("/api/timeline?status=completed&flagged_only=true")) == ["mock-b"]
    assert _ids(log.get("/api/timeline?status=ongoing&flagged_only=true")) == []
    counts = log.get("/api/timeline?status=ongoing").json()["counts"]
    assert counts["ended"] == 1 and counts["working"] == 1 and counts["your-turn"] == 1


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


def test_issue_routes(log):
    issue = log.post(
        "/api/issues", json={"kind": "issue", "title": " Bug ", "description": "d", "repo": "example/r",
                              "session_id": "mock-a"},
    ).json()
    assert issue["title"] == "Bug" and issue["status"] == "open" and issue["found_in"] == "mock-a"
    linked = log.post(f"/api/issues/{issue['id']}/sessions", json={"session_id": "mock-b"}).json()
    assert [(s["session_id"], s["role"]) for s in linked["sessions"]] == [("mock-a", "found"), ("mock-b", "working")]
    updated = log.patch(f"/api/issues/{issue['id']}", json={"status": "written", "issue_url": "https://example.com/9"})
    assert updated.json()["status"] == "written" and updated.json()["issue_url"] == "https://example.com/9"
    assert [i["id"] for i in log.get("/api/issues?session_id=mock-b").json()["issues"]] == [issue["id"]]
    assert log.get("/api/issues?status=closed").json()["issues"] == []
    assert log.get("/api/issues?status=weird").status_code == 422


def test_issue_validation(log):
    assert log.post("/api/issues", json={"kind": "task", "title": "x"}).status_code == 422
    assert log.post("/api/issues", json={"kind": "issue", "title": " "}).status_code == 422
    assert log.post("/api/issues", json={"kind": "issue", "title": "x", "session_id": "mock-nope"}).status_code == 404
    assert log.patch("/api/issues/99", json={"status": "closed"}).status_code == 404
    assert log.post("/api/issues/99/sessions", json={"session_id": "mock-a"}).status_code == 404
    issue = log.post("/api/issues", json={"kind": "issue", "title": "x"}).json()
    assert log.patch(f"/api/issues/{issue['id']}", json={"status": "bogus"}).status_code == 422
    assert log.post(f"/api/issues/{issue['id']}/sessions", json={"session_id": "mock-a", "role": "x"}).status_code == 422
    assert log.post(f"/api/issues/{issue['id']}/sessions", json={"session_id": "mock-zzz"}).status_code == 404


def test_writes_refuse_a_remote_device_even_with_a_token(log, monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    remote = TestClient(
        app_main.app, base_url="http://192.168.1.5", client=("192.168.1.9", 50000),
        headers={"Authorization": f"Bearer {TOKEN}", "X-Requested-With": "ledger"},
    )
    assert remote.post("/api/sessions/mock-a/checkpoints", json={"summary": "x"}).status_code == 403
    assert remote.post("/api/sessions/mock-a/handover", json={"text": "x"}).status_code == 403
    assert remote.post("/api/issues", json={"kind": "issue", "title": "x"}).status_code == 403
    assert remote.patch("/api/issues/1", json={"status": "closed"}).status_code == 403
    assert remote.post("/api/issues/1/sessions", json={"session_id": "mock-a"}).status_code == 403
    assert remote.get("/api/timeline").status_code == 200
    assert log.get("/api/issues").json()["issues"] == []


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
    assert set(_rows(log.get("/api/transcripts?status=completed"))) == {"mock-b", "mock-old"}
    assert _rows(log.get("/api/transcripts?status=handed-over")) == {}


def test_transcripts_flagged_only_lists_sessions_with_an_open_flag(log):
    assert _rows(log.get("/api/transcripts?flagged_only=true")) == {}
    session_log_service.create_issue("issue", "A flaw", "", "", "mock-b", "")
    assert set(_rows(log.get("/api/transcripts?flagged_only=true"))) == {"mock-b"}


def test_transcripts_refuse_a_bad_range_or_status(log):
    assert log.get("/api/transcripts?range=year").status_code == 422
    assert log.get("/api/transcripts?status=bogus").status_code == 422


# --- retry -----------------------------------------------------------------------------------------

def test_retry_summarises_now_and_is_local_only(log, monkeypatch):
    from app.services import checkpoint_service

    class Fake:
        def ask(self, prompt, model="haiku"):
            return "Retried summary."

    monkeypatch.setattr(checkpoint_service, "cli", Fake())
    response = log.post("/api/sessions/mock-a/checkpoints/retry")
    assert response.status_code == 200
    assert (response.json()["state"], response.json()["summary"]) == ("ok", "Retried summary.")
    # Nothing new now.
    assert log.post("/api/sessions/mock-a/checkpoints/retry").status_code == 409
    assert log.post("/api/sessions/nope/checkpoints/retry").status_code == 404


def test_retry_from_a_remote_device_is_refused(log, monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    from test_api_data import _remote_client

    assert _remote_client().post("/api/sessions/mock-a/checkpoints/retry").status_code == 403
