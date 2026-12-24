"""Follow-ups over HTTP: the routes, their errors, and that only this PC can change anything."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.routing import iter_route_contexts

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.main import app
from app.repositories import checkpoint_flag_store, message_flag_store, note_store, session_log_store as store
from app.repositories.db import connection, snapshot
from app.services import follow_up_service, issue_service, session_log_service
from test_api_data import TOKEN, _add_session, _client, _remote_client

CWD = "/h/alpha"


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    """Two ended sessions; the number of the Waiting handover follow-up of `mock-a`."""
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
    return follow_up_service.create_for_handover("mock-a", handover)["id"]


def _stored():
    with connection.connect_history() as conn:
        return list(conn.iterdump())


def _listed(client, **params):
    return client.get("/api/follow-ups", params=params).json()["follow_ups"]


def test_the_timeline_card_carries_the_follow_up_and_the_resume_prompt(world):
    card = next(c for c in _client().get("/api/timeline").json()["cards"] if c["session_id"] == "mock-a")

    assert card["status"] == "handed-over"
    assert card["handover"]["follow_up"]["id"] == world and card["handover"]["follow_up_error"] == ""
    assert f"(Ledger follow-up FU-{world})" in card["handover"]["resume_prompt"]
    assert card["follow_up"] == {
        "waiting": {"id": world, "title": card["handover"]["follow_up"]["title"]},
        "continued_in": None, "continues": None,
    }
    assert "handover_follow_up" not in card


def test_the_sessions_list_and_the_session_card_carry_the_handover(world):
    client = _client()
    rows = {r["session_id"]: r for r in client.get("/api/transcripts").json()["items"]}
    own = client.get("/api/sessions/mock-a").json()
    other = client.get("/api/sessions/mock-b").json()

    none = {"waiting": None, "continued_in": None, "continues": None}
    assert rows["mock-a"]["handover"]["resume_prompt"] and rows["mock-a"]["follow_up"]["waiting"]["id"] == world
    assert rows["mock-b"]["handover"] is None and rows["mock-b"]["follow_up"] == none
    assert own["follow_up"]["waiting"]["id"] == world and other["follow_up"] == none
    assert other["handover"] is None
    for payload in (rows["mock-a"], own):
        assert "handover_follow_up" not in payload and "handover_trace" not in payload


def test_every_session_payload_links_a_continued_handover_both_ways(world):
    follow_up_service.link(world, "mock-b")
    client = _client()
    stored = _stored()

    rows = {r["session_id"]: r["follow_up"] for r in client.get("/api/transcripts").json()["items"]}
    cards = {c["session_id"]: c["follow_up"] for c in client.get("/api/timeline").json()["cards"]}
    own = {sid: client.get(f"/api/sessions/{sid}").json()["follow_up"] for sid in ("mock-a", "mock-b")}
    report = client.get("/api/progress-report").json()
    lines = {i["session_id"]: i["follow_up"] for p in report["projects"] for i in p["completed"]}

    assert rows == cards == own == lines
    assert rows["mock-a"]["continued_in"]["session_id"] == "mock-b" and rows["mock-a"]["continues"] is None
    assert rows["mock-b"]["continues"]["session_id"] == "mock-a" and rows["mock-b"]["continued_in"] is None
    assert _stored() == stored


def test_the_list_filters_and_one_follow_up_carries_its_steps_and_handover(world):
    client = _client()

    one = client.get(f"/api/follow-ups/{world}").json()["follow_up"]

    assert (one["kind"], one["status"], one["current_session"]) == ("handover", "waiting", None)
    assert [s["kind"] for s in one["steps"]] == ["handover_written"]
    assert one["handover"]["session_id"] == "mock-a" and one["handover"]["pointer"] == "handover-build-mock-a.md"
    assert [f["id"] for f in _listed(client, status="waiting", kind="handover", session_id="mock-a")] == [world]
    assert _listed(client, status="done") == [] and _listed(client, session_id="mock-b") == []
    assert client.get("/api/follow-ups?status=open").status_code == 422
    assert client.get("/api/follow-ups?kind=issue").status_code == 422
    assert client.get("/api/follow-ups?session_id=no%20such").status_code == 422


def test_flagging_a_session_answers_201_with_the_follow_up_and_its_action(world):
    client = _client()

    resp = client.post("/api/follow-ups", json={"session_id": "mock-b", "kind": "bookmark", "note": "look here"})

    assert resp.status_code == 201 and resp.json()["action_id"]
    follow_up = resp.json()["follow_up"]
    assert (follow_up["kind"], follow_up["status"], follow_up["title"]) == ("bookmark", "waiting", "look here")
    assert follow_up["flagged_in"]["session_id"] == "mock-b"
    assert client.post("/api/follow-ups", json={"session_id": "mock-nope", "kind": "bookmark"}).status_code == 404
    assert client.post("/api/follow-ups", json={"session_id": "mock-b", "kind": "handover"}).status_code == 422
    assert client.post("/api/follow-ups", json={"session_id": "mock-b"}).status_code == 422


def test_link_done_reopen_and_undo(world):
    client = _client()
    url = f"/api/follow-ups/{world}"

    linked = client.post(f"{url}/link", json={"session_id": "mock-b"}).json()
    assert linked["follow_up"]["status"] == "done"
    assert linked["follow_up"]["current_session"]["session_id"] == "mock-b"
    assert client.post(f"{url}/done").status_code == 409  # already done
    reopened = client.post(f"{url}/reopen").json()
    assert reopened["follow_up"]["status"] == "waiting" and reopened["action_id"]
    assert client.post(f"{url}/undo", json={"action_id": linked["action_id"]}).status_code == 409  # before a reopen
    done = client.post(f"{url}/done").json()
    undone = client.post(f"{url}/undo", json={"action_id": done["action_id"]})
    assert undone.status_code == 200 and undone.json()["follow_up"]["status"] == "waiting"
    assert client.post(f"{url}/undo", json={"action_id": done["action_id"]}).status_code == 409  # twice
    assert client.post(f"{url}/reopen").status_code == 409  # not done


def test_undo_a_reopen_and_restore_an_undone_link(world):
    client = _client()
    url = f"/api/follow-ups/{world}"
    linked = client.post(f"{url}/link", json={"session_id": "mock-b"}).json()
    action = {"action_id": linked["action_id"]}
    reopened = client.post(f"{url}/reopen").json()

    undone = client.post(f"{url}/undo", json={"action_id": reopened["action_id"]})

    assert undone.status_code == 200 and undone.json()["follow_up"]["status"] == "done"
    assert client.post(f"{url}/restore", json=action).status_code == 409  # not undone
    client.post(f"{url}/undo", json=action)
    restored = client.post(f"{url}/restore", json=action)
    assert restored.status_code == 200 and restored.json()["follow_up"]["status"] == "done"
    assert client.post(f"{url}/restore", json=action).status_code == 409  # twice


def test_an_undo_from_before_restore_existed_cannot_be_put_back(world):
    client = _client()
    url = f"/api/follow-ups/{world}"
    action = {"action_id": client.post(f"{url}/link", json={"session_id": "mock-b"}).json()["action_id"]}
    undone = client.post(f"{url}/undo", json=action)
    assert "is_restorable" not in undone.text
    with connection.connect_history() as conn:
        conn.execute("ALTER TABLE follow_up_events DROP COLUMN is_restorable")

    assert client.post(f"{url}/restore", json=action).status_code == 409


def test_link_errors(world):
    client = _client()
    url = f"/api/follow-ups/{world}/link"

    assert client.post(url, json={"session_id": "mock-gone"}).status_code == 404
    assert client.post(url, json={"session_id": "no such"}).status_code == 422
    assert client.post(url, json={"session_id": "mock-b", "role": "working"}).status_code == 422
    flagged = client.post("/api/follow-ups", json={"session_id": "mock-a", "kind": "fix-later"}).json()
    fix = f"/api/follow-ups/{flagged['follow_up']['id']}/link"
    assert client.post(fix, json={"session_id": "mock-b"}).status_code == 200
    assert client.post(fix, json={"session_id": "mock-b"}).status_code == 409  # already the linked one


@pytest.mark.parametrize("method, suffix, body", [
    ("get", "", None), ("get", "/trace", None), ("post", "/link", {"session_id": "mock-a"}),
    ("post", "/done", None), ("post", "/reopen", None), ("post", "/undo", {"action_id": "x"}),
    ("post", "/restore", {"action_id": "x"}),
    ("post", "/github-issue", {"target_id": "x", "title": "T"}),
])
def test_an_unknown_follow_up_is_404(world, method, suffix, body):
    kwargs = {} if body is None else {"json": body}

    assert getattr(_client(), method)(f"/api/follow-ups/999{suffix}", **kwargs).status_code == 404


def test_the_trace_route_shows_where_it_went(world):
    client = _client()
    client.post(f"/api/follow-ups/{world}/link", json={"session_id": "mock-b"})

    body = client.get(f"/api/follow-ups/{world}/trace").json()

    assert (body["follow_up"]["number"], body["follow_up"]["status"]) == (world, "done")
    assert body["current_session"]["session_id"] == "mock-b"
    assert [e["kind"] for e in body["events"]] == ["handover_written", "linked"]
    assert body["markdown"].splitlines()[2] == "status: Done"


def test_saving_a_handover_text_makes_its_follow_up_once(world):
    client = _client()

    saved = client.post("/api/sessions/mock-b/handover", json={"text": "goal: y", "pointer": "h.md"})

    assert saved.status_code == 200
    body = saved.json()
    assert body["handover"]["text"] == "goal: y" and body["follow_up"]["status"] == "waiting"
    assert [f["id"] for f in _listed(client, session_id="mock-b")] == [body["follow_up"]["id"]]
    again = client.post("/api/sessions/mock-b/handover", json={"text": "goal: z"}).json()
    assert again["follow_up"]["id"] == body["follow_up"]["id"] and len(store.list_follow_ups()) == 2
    assert client.post("/api/sessions/mock-b/handover", json={"text": "  "}).status_code == 422
    assert client.post("/api/sessions/mock-nope/handover", json={"text": "x"}).status_code == 404


def test_retry_making_the_follow_up_is_idempotent_and_needs_a_handover(world):
    client = _client()

    again = client.post("/api/sessions/mock-a/handover/follow-up").json()

    assert again["follow_up"]["id"] == world and len(store.list_follow_ups()) == 1
    assert client.post("/api/sessions/mock-b/handover/follow-up").status_code == 404
    session_log_service.save_handover("mock-b", "## Goal\ny", "", message_count=1)  # one with no follow-up
    made = client.post("/api/sessions/mock-b/handover/follow-up").json()
    assert made["follow_up"]["id"] != world and len(store.list_follow_ups()) == 2


def test_an_older_handover_is_read_by_its_file_name(world):
    session_log_service.save_handover("mock-a", "## Goal\nsecond", "handover-build-mock-a-2.md", message_count=2)
    client = _client()

    latest = client.get("/api/sessions/mock-a/handover").json()
    first = client.get("/api/sessions/mock-a/handover", params={"file": "handover-build-mock-a.md"}).json()

    assert latest["text"].endswith("second") and first["text"].endswith("x")
    assert client.get("/api/sessions/mock-a/handover", params={"file": "nope.md"}).status_code == 404


def test_the_old_issue_routes_are_gone(world):
    client = _client()

    assert client.get("/api/issues").status_code == 404
    assert client.get(f"/api/issues/{world}/trace").status_code == 404
    assert client.post("/api/issues", json={}).status_code in (404, 405)
    assert client.post("/api/sessions/mock-a/handover/issue").status_code in (404, 405)
    assert client.delete("/api/message-flags/1").status_code in (404, 405)
    assert client.delete("/api/checkpoint-flags/1").status_code in (404, 405)
    assert client.put("/api/message-flags/1/issue", json={"issue_id": 1}).status_code in (404, 405)
    assert client.post("/api/checkpoint-flags/1/raise-issue", json={"title": "x"}).status_code in (404, 405)


# One valid request for every route that writes, so that only locality can refuse it. A new write route fails the
# test below until it is listed here.
_WRITES = {
    ("POST", "/api/follow-ups"): {"session_id": "mock-b", "kind": "bookmark"},
    ("POST", "/api/follow-ups/draft"): {"note": "x"},
    ("POST", "/api/follow-ups/{follow_up_id}/link"): {"session_id": "mock-b"},
    ("POST", "/api/follow-ups/{follow_up_id}/prompt"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/done"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/reopen"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/undo"): {"action_id": "x"},
    ("POST", "/api/follow-ups/{follow_up_id}/restore"): {"action_id": "x"},
    ("POST", "/api/follow-ups/{follow_up_id}/github-issue"): {"target_id": "x", "title": "T"},
    ("POST", "/api/sessions/{session_id}/handover"): {"text": "x"},
    ("POST", "/api/sessions/{session_id}/handover/follow-up"): None,
    ("POST", "/api/sessions/{session_id}/handover/estimate"): None,
    ("POST", "/api/sessions/{session_id}/handover/write"): {"confirmed": True},
    ("POST", "/api/sessions/{session_id}/message-flags"): {"index": 0, "kind": "bookmark"},
    ("POST", "/api/sessions/{session_id}/checkpoint-flags"): {"started": True, "kind": "bookmark"},
    ("PATCH", "/api/checkpoint-flags/{flag_id}"): {"note": "n"},
    ("POST", "/api/notes"): {"text": "y"},
    ("PATCH", "/api/notes/{note_id}"): {"text": "hack"},
    ("DELETE", "/api/notes/{note_id}"): None,
    ("POST", "/api/notes/{note_id}/done"): None,
    ("POST", "/api/notes/{note_id}/flag"): {"kind": "bookmark"},
    ("POST", "/api/notes/{note_id}/snooze"): {"until": "hour"},
}


def test_every_write_is_refused_from_another_device_and_stores_nothing(world, monkeypatch):
    class NoCli:
        def create_issue(self, *args):
            raise AssertionError("an issue was created for a remote caller")

    monkeypatch.setattr(issue_service, "cli", NoCli())
    note = note_store.create_note(note_store.NewNote("thought", "x", "mock-a", "", None), "2024-01-01T10:00:00+00:00")
    _, flag = checkpoint_flag_store.create_flag(
        checkpoint_flag_store.NewCheckpointFlag("mock-a", None, None, "x"),
        store.NewFollowUp("fix-later", "x"), "2024-01-01T10:00:00+00:00",
    )
    ids = {"follow_up_id": world, "session_id": "mock-a", "flag_id": flag["id"], "note_id": note["id"]}
    routes = {
        (method, context.path)
        for context in iter_route_contexts(app.routes)
        if any(word in (context.path or "") for word in ("follow-up", "flags", "notes", "handover"))
        for method in context.methods - {"GET", "HEAD", "OPTIONS"}
    }
    assert routes == set(_WRITES)
    remote = _remote_client()
    before = _stored()

    for (method, path), body in _WRITES.items():
        response = remote.request(method, path.format(**ids), **({} if body is None else {"json": body}))
        assert response.status_code == 403, f"{method} {path}: {response.status_code}"

    assert _stored() == before and message_flag_store.list_flags("mock-a") == []


def test_reads_from_another_device_answer_and_record_nothing(world):
    remote = _remote_client()
    before = _stored()

    for path in ("/api/follow-ups", f"/api/follow-ups/{world}", f"/api/follow-ups/{world}/trace", "/api/notes"):
        assert remote.get(path).status_code == 200, path

    assert _stored() == before
