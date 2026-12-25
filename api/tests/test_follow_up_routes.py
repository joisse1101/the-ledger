"""Follow-ups over HTTP: the routes, their errors, and that only this PC can change anything."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.routing import iter_route_contexts

from app import deps
from app.core import headless
from app.domain.live_snapshot import LiveSnapshot
from app.main import app
from app.repositories import checkpoint_flag_store, message_flag_store, note_store, session_log_store as store
from app.repositories.db import connection, history, snapshot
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
    ("POST", "/api/follow-ups/done"): {"items": [{"id": 1}]},
    ("POST", "/api/follow-ups/undo"): {"action_id": "x"},
    ("POST", "/api/follow-ups/{follow_up_id}/link"): {"session_id": "mock-b"},
    ("POST", "/api/follow-ups/{follow_up_id}/prompt"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/done"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/dismiss"): {"session_id": "mock-b"},
    ("POST", "/api/follow-ups/{follow_up_id}/reopen"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/undo"): {"action_id": "x"},
    ("POST", "/api/follow-ups/{follow_up_id}/restore"): {"action_id": "x"},
    ("POST", "/api/follow-ups/{follow_up_id}/github-issue"): {"target_id": "x", "title": "T"},
    ("POST", "/api/issue-links/read"): {"text": "#1"},
    ("POST", "/api/follow-ups/{follow_up_id}/issues"): {"text": "https://github.com/alice/mock-app/issues/1"},
    ("DELETE", "/api/follow-ups/{follow_up_id}/issues/{issue_id}"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/issues/{issue_id}/restore"): None,
    ("POST", "/api/follow-ups/{follow_up_id}/check-issues"): None,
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
    ids = {"follow_up_id": world, "session_id": "mock-a", "flag_id": flag["id"], "note_id": note["id"], "issue_id": 1}
    routes = {
        (method, context.path)
        for context in iter_route_contexts(app.routes)
        if any(word in (context.path or "") for word in ("follow-up", "flags", "notes", "handover", "issue-links"))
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


# ---- The suggestion ----


def _later(hours: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat()


def _edit(session_id: str, *paths: str) -> None:
    history.upsert_edited_files(
        [{"session_id": session_id, "edited_files": [{"path": p, "last_edited_at": None} for p in paths]}]
    )


@pytest.fixture
def suggesting(world, isolated_db, write_transcript):
    """`mock-c` started after the handover of `mock-a` and edited a file it edited: the follow-up's number."""
    _add_session(isolated_db, write_transcript, "mock-c", CWD, text="carry the parser on", ts=_later(1))
    snapshot.refresh()
    _edit("mock-a", "src/parser.py", "README.md")
    _edit("mock-c", "src/parser.py")
    return world


def _suggestion(client, follow_up_id):
    return client.get(f"/api/follow-ups/{follow_up_id}").json()["follow_up"]["suggestion"]


def test_every_view_of_a_follow_up_carries_the_suggestion_and_reading_records_nothing(suggesting):
    client = _client()
    before = _stored()

    one = _suggestion(client, suggesting)
    assert one == {
        "session_id": "mock-c", "title": one["title"], "started_at": one["started_at"], "shared_file": "parser.py",
        "shared_count": 1,
    }
    assert one["title"] and one["started_at"].endswith("+00:00")
    assert _listed(client)[0]["suggestion"] == one
    assert client.get(f"/api/follow-ups/{suggesting}/trace").json()["suggestion"] == one
    assert _stored() == before


def test_a_fix_later_or_a_bookmark_of_the_same_session_gets_no_suggestion(suggesting):
    client = _client()
    for kind in ("fix-later", "bookmark"):
        flagged = client.post("/api/follow-ups", json={"session_id": "mock-a", "kind": kind}).json()
        assert flagged["follow_up"]["status"] == "waiting" and flagged["follow_up"]["suggestion"] is None
    assert _suggestion(client, suggesting)["session_id"] == "mock-c"


def test_yes_links_the_suggested_session(suggesting):
    answer = _client().post(f"/api/follow-ups/{suggesting}/link", json={"session_id": "mock-c"}).json()
    assert answer["follow_up"]["status"] == "done" and answer["follow_up"]["suggestion"] is None
    assert answer["follow_up"]["current_session"]["session_id"] == "mock-c"


def test_no_is_remembered_until_it_is_undone(suggesting):
    client = _client()
    said = client.post(f"/api/follow-ups/{suggesting}/dismiss", json={"session_id": "mock-c"}).json()
    follow_up = said["follow_up"]
    assert (follow_up["status"], follow_up["suggestion"], follow_up["current_session"]) == ("waiting", None, None)
    assert follow_up["steps"][-1]["kind"] == "dismissed" and follow_up["steps"][-1]["undoable"]
    text = client.get(f"/api/follow-ups/{suggesting}/trace").json()["markdown"]
    assert "Suggestion declined, session mock-c" in text

    action = {"action_id": said["action_id"]}
    undone = client.post(f"/api/follow-ups/{suggesting}/undo", json=action).json()["follow_up"]
    assert undone["suggestion"]["session_id"] == "mock-c"
    restored = client.post(f"/api/follow-ups/{suggesting}/restore", json=action).json()["follow_up"]
    assert restored["suggestion"] is None


def test_the_next_match_is_suggested_after_a_no(suggesting, isolated_db, write_transcript):
    client = _client()
    client.post(f"/api/follow-ups/{suggesting}/dismiss", json={"session_id": "mock-c"})
    _add_session(isolated_db, write_transcript, "mock-d", CWD, text="also the parser", ts=_later(2))
    snapshot.refresh()
    _edit("mock-d", "src/parser.py")

    assert _suggestion(client, suggesting)["session_id"] == "mock-d"


def test_done_with_the_suggestion_links_it_and_one_undo_takes_both_back(suggesting):
    client = _client()
    said = client.post(f"/api/follow-ups/{suggesting}/done", json={"link_session_id": "mock-c"}).json()
    steps = said["follow_up"]["steps"][-2:]
    assert [s["kind"] for s in steps] == ["linked", "done"]
    assert {s["action_id"] for s in steps} == {said["action_id"]}
    assert said["follow_up"]["status"] == "done"

    action = {"action_id": said["action_id"]}
    undone = client.post(f"/api/follow-ups/{suggesting}/undo", json=action).json()["follow_up"]
    assert (undone["status"], undone["current_session"]) == ("waiting", None)
    # Linked by hand and undone: the same session is suggested again.
    assert undone["suggestion"]["session_id"] == "mock-c"
    restored = client.post(f"/api/follow-ups/{suggesting}/restore", json=action).json()["follow_up"]
    assert [s["kind"] for s in restored["steps"][-2:]] == ["linked", "done"] and restored["status"] == "done"


@pytest.mark.parametrize("body", [None, {}])
def test_done_without_a_session_links_nothing(suggesting, body):
    extra = {} if body is None else {"json": body}
    follow_up = _client().post(f"/api/follow-ups/{suggesting}/done", **extra).json()["follow_up"]
    assert (follow_up["status"], follow_up["current_session"], follow_up["suggestion"]) == ("done", None, None)


@pytest.mark.parametrize("suffix, key", [("done", "link_session_id"), ("dismiss", "session_id")])
def test_a_session_that_is_not_the_suggestion_is_a_conflict_and_nothing_changes(suggesting, suffix, key):
    client = _client()
    before = _stored()

    response = client.post(f"/api/follow-ups/{suggesting}/{suffix}", json={key: "mock-b"})

    assert response.status_code == 409 and response.json()["detail"]
    assert _stored() == before


@pytest.mark.parametrize("suffix, body", [
    ("done", {"link_session_id": "mock-c"}), ("dismiss", {"session_id": "mock-c"}),
])
def test_answering_the_suggestion_from_another_device_is_refused(suggesting, suffix, body):
    before = _stored()
    assert _remote_client().post(f"/api/follow-ups/{suggesting}/{suffix}", json=body).status_code == 403
    assert _stored() == before


def test_a_pickup_the_user_undid_is_not_suggested(suggesting):
    event = store.NewEvent("picked_up", "prompt", "mock-c", "x")
    store.add_event(suggesting, "mock-action", event, _later(1), lambda f, e: "done")
    store.undo_action(suggesting, "mock-action", _later(1), lambda f, e: "waiting")

    assert _suggestion(_client(), suggesting) is None


def test_a_child_session_and_a_run_of_the_ledger_are_not_suggested(suggesting, monkeypatch):
    with connection.connect() as conn:
        conn.execute("UPDATE transcripts SET parent_session_id = 'mock-a' WHERE session_id = 'mock-c'")
    assert _suggestion(_client(), suggesting) is None

    with connection.connect() as conn:
        conn.execute("UPDATE transcripts SET parent_session_id = NULL WHERE session_id = 'mock-c'")
    assert _suggestion(_client(), suggesting)["session_id"] == "mock-c"
    monkeypatch.setattr(headless, "is_headless_cwd", lambda cwd: True)
    assert _suggestion(_client(), suggesting) is None


def test_the_picker_puts_one_project_first_and_finds_by_title_and_project(world, isolated_db, write_transcript):
    _add_session(isolated_db, write_transcript, "mock-z", "/h/zulu", text="other work", ts=_later(1))
    snapshot.refresh()
    with connection.connect() as conn:
        conn.execute("UPDATE transcripts SET title = 'mock heading' WHERE session_id = 'mock-b'")
    client = _client()

    def ids(**params):
        answer = client.get("/api/transcripts", params=params).json()
        return [item["session_id"] for item in answer["items"]]

    assert ids()[0] == "mock-z"
    assert ids(first_project="alpha")[-1] == "mock-z"
    assert ids(first_project="alpha", limit=2, offset=2) == ["mock-z"]
    assert ids(search_names=True, q="heading") == ["mock-b"]
    assert ids(search_names=True, q="zulu") == ["mock-z"]
    assert ids(first_project="alpha", q="heading") == []
    assert ids(q="heading") == []


# ---- Several at once ----


def _handover(session_id: str, hours_ago: float = 0) -> int:
    """A new Waiting handover follow-up of `session_id`, written `hours_ago`."""
    written_at = _later(-hours_ago)
    handover = store.add_handover(session_id, written_at, "", "## Goal\ny", 1)
    return follow_up_service.create_for_handover(session_id, handover)["id"]


@pytest.fixture
def several(suggesting, isolated_db, write_transcript):
    """Three Waiting handovers. The first has `mock-c` suggested."""
    for session_id in ("mock-e", "mock-f"):
        _add_session(isolated_db, write_transcript, session_id, CWD, text="other", ts=_later(-1))
    snapshot.refresh()
    return [suggesting, _handover("mock-e"), _handover("mock-f")]


def _items(ids):
    return {"items": [{"id": ids[0], "link_session_id": "mock-c"}, *({"id": i} for i in ids[1:])]}


def _statuses(client, ids):
    return [client.get(f"/api/follow-ups/{i}").json()["follow_up"]["status"] for i in ids]


def test_several_are_marked_done_as_one_action_with_and_without_sessions(several):
    response = _client().post("/api/follow-ups/done", json=_items(several))

    body = response.json()
    assert response.status_code == 200 and [f["id"] for f in body["follow_ups"]] == several
    assert [f["status"] for f in body["follow_ups"]] == ["done"] * 3
    assert [(f["current_session"] or {}).get("session_id") for f in body["follow_ups"]] == ["mock-c", None, None]
    assert {f["steps"][-1]["action_id"] for f in body["follow_ups"]} == {body["action_id"]}
    assert [f["waiting_since"] for f in body["follow_ups"]] == [None] * 3


@pytest.mark.parametrize("meanwhile, reason", [("done", "not-waiting"), ("dismiss", "suggestion-changed")])
def test_one_that_changed_meanwhile_is_a_conflict_that_names_it_and_nothing_changes(several, meanwhile, reason):
    client = _client()
    changed = several[1] if meanwhile == "done" else several[0]
    body = None if meanwhile == "done" else {"session_id": "mock-c"}
    client.post(f"/api/follow-ups/{changed}/{meanwhile}", **({} if body is None else {"json": body}))
    before = _stored()

    response = client.post("/api/follow-ups/done", json=_items(several))

    assert response.status_code == 409 and response.json()["detail"]
    [conflict] = response.json()["conflicts"]
    assert (conflict["id"], conflict["reason"]) == (changed, reason) and conflict["title"]
    assert _stored() == before


def test_a_set_with_an_unknown_id_a_double_id_or_no_handover_changes_nothing(several):
    client = _client()
    flagged = client.post("/api/follow-ups", json={"session_id": "mock-b", "kind": "fix-later"}).json()
    other = flagged["follow_up"]["id"]
    before = _stored()

    def post(*ids):
        return client.post("/api/follow-ups/done", json={"items": [{"id": i} for i in ids]}).status_code

    assert post() == 422
    assert post(several[0], several[0]) == 422
    assert post(several[0], other) == 422
    assert post(several[0], 999) == 404
    assert post(*range(1, 502)) == 422
    assert _stored() == before


def test_one_undo_restores_exactly_the_set_with_its_suggestion(several):
    client = _client()
    other = _handover("mock-b")
    client.post(f"/api/follow-ups/{other}/done")
    action = {"action_id": client.post("/api/follow-ups/done", json=_items(several)).json()["action_id"]}

    response = client.post("/api/follow-ups/undo", json=action)

    body = response.json()
    assert response.status_code == 200 and body["skipped"] == [] and body["action_id"] == action["action_id"]
    assert [f["id"] for f in body["follow_ups"]] == several
    assert [(f["status"], f["current_session"]) for f in body["follow_ups"]] == [("waiting", None)] * 3
    assert body["follow_ups"][0]["suggestion"]["session_id"] == "mock-c"
    assert _statuses(client, [other]) == ["done"]
    before = _stored()
    assert client.post("/api/follow-ups/undo", json=action).status_code == 409  # twice
    assert client.post("/api/follow-ups/undo", json={"action_id": "mock-none"}).status_code == 404
    assert _stored() == before


def test_the_set_undo_skips_one_that_was_reopened_and_names_it(several):
    client = _client()
    action = {"action_id": client.post("/api/follow-ups/done", json=_items(several)).json()["action_id"]}
    reopened = client.post(f"/api/follow-ups/{several[1]}/reopen").json()["follow_up"]

    body = client.post("/api/follow-ups/undo", json=action).json()

    assert body["skipped"] == [{"id": several[1], "title": reopened["title"]}]
    assert [f["id"] for f in body["follow_ups"]] == [several[0], several[2]]
    after = client.get(f"/api/follow-ups/{several[1]}").json()["follow_up"]
    assert after["steps"] == reopened["steps"]


def test_the_single_undo_of_a_set_takes_back_one_and_the_set_undo_the_rest(several):
    client = _client()
    action = {"action_id": client.post("/api/follow-ups/done", json=_items(several)).json()["action_id"]}

    one = client.post(f"/api/follow-ups/{several[0]}/undo", json=action).json()["follow_up"]
    assert one["status"] == "waiting" and _statuses(client, several[1:]) == ["done", "done"]
    body = client.post("/api/follow-ups/undo", json=action).json()

    # The one already undone has nothing left of the action: it is neither undone again nor skipped.
    assert [f["id"] for f in body["follow_ups"]] == several[1:] and body["skipped"] == []
    assert _statuses(client, several) == ["waiting"] * 3


def test_waiting_since_is_the_newest_handover_note_of_a_waiting_handover(world):
    client = _client()
    old = _handover("mock-b", hours_ago=200)

    def since(follow_up_id):
        return client.get(f"/api/follow-ups/{follow_up_id}").json()["follow_up"]["waiting_since"]

    first = since(old)
    assert datetime.now(timezone.utc) - datetime.fromisoformat(first) > timedelta(hours=199)
    client.post(f"/api/follow-ups/{old}/done")
    assert since(old) is None
    client.post(f"/api/follow-ups/{old}/reopen")
    assert since(old) == first  # a reopen does not make the note newer
    assert _handover("mock-b") == old and since(old) > first
    flagged = client.post("/api/follow-ups", json={"session_id": "mock-b", "kind": "bookmark"}).json()
    assert flagged["follow_up"]["waiting_since"] is None
