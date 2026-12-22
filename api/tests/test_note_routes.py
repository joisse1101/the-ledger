"""Notes over HTTP: local-only writes, the due list, Issue notes, session history and an issue's trace."""

from datetime import date, timedelta

import pytest

from app import deps
from app.repositories import session_log_store as store
from app.repositories.db import paths, snapshot
from test_api_data import TOKEN, _client, _remote_client, _use_live

SID = "mock-a"


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path("/h/alpha") / f"{SID}.jsonl", [
        {"type": "user", "uuid": "mock-u1", "timestamp": "2024-01-01T10:00:00Z", "cwd": "/h/alpha",
         "sessionId": SID, "message": {"content": "hello"}},
    ])
    snapshot.refresh()
    _use_live(monkeypatch, [])
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return isolated_db


def _post(**body):
    return _client().post("/api/notes", json=body)


def test_a_quick_thought_saves_with_only_text(world):
    resp = _post(text="remember")
    assert resp.status_code == 201
    note = resp.json()["note"]
    assert (note["kind"], note["session_id"], note["issue_id"], note["remind_at"]) == ("thought", None, None, None)


def test_empty_text_and_a_bad_day_are_refused_as_invalid(world):
    assert _post(text=" ").status_code == 422
    assert _post(text="x", remind_on="not-a-day").status_code == 422
    assert _client().get("/api/notes").json()["notes"] == []


def test_a_past_reminder_is_refused_and_today_is_allowed(world):
    assert _post(text="x", remind_on=(date.today() - timedelta(days=1)).isoformat()).status_code == 422
    assert _post(text="x", remind_on=date.today().isoformat()).status_code == 201


def test_an_unknown_session_or_issue_is_404(world):
    assert _post(text="x", session_id="mock-none").status_code == 404
    assert _post(text="x", issue_id=99).status_code == 404


def test_an_issue_note_needs_a_repo(world):
    assert _post(kind="issue", text="Cache bug").status_code == 422
    assert store.list_issues() == []


def test_a_session_note_shows_in_the_session_history_list(world):
    saved = _post(kind="log", text="tried the fix", session_id=SID).json()["note"]
    _post(text="elsewhere")
    listed = _client().get("/api/notes", params={"session_id": SID}).json()["notes"]
    assert [n["id"] for n in listed] == [saved["id"]]


def test_an_issue_note_is_an_issue_added_by_the_user_with_its_next_action(world):
    note = _post(kind="issue", text="Cache bug", repo="alpha", next_action="reproduce").json()["note"]
    issues = _client().get("/api/issues").json()["issues"]
    assert len(issues) == 1
    issue = issues[0]
    assert (issue["id"], issue["status"], issue["repo"], issue["added_by_user"], issue["next_action"]) == (
        note["issue_id"], "open", "alpha", True, "reproduce")
    assert issue["evidence_count"] == 0 and issue["sessions"] == []
    assert [n["id"] for n in issue["notes"]] == [note["id"]]


def test_a_note_tagged_to_an_issue_joins_its_trace_oldest_first(world):
    issue = store.create_issue("issue", "Parser", "", "", "2024-01-01T10:00:00+00:00")
    first = _post(text="one", issue_id=issue["id"]).json()["note"]
    second = _post(kind="log", text="two", issue_id=issue["id"], next_action="check").json()["note"]
    got = _client().get("/api/issues").json()["issues"][0]
    assert [n["id"] for n in got["notes"]] == [first["id"], second["id"]]
    assert got["added_by_user"] is False and got["next_action"] == ""
    assert [n["id"] for n in _client().get("/api/notes", params={"issue_id": issue["id"]}).json()["notes"]] == [
        first["id"], second["id"]]


def test_done_and_snooze_go_through_the_due_list(world):
    note = _post(text="x", remind_on=date.today().isoformat()).json()["note"]
    # Today at 08:00 local may be later than now; force it due.
    from app.repositories import note_store
    note_store.set_remind_at(note["id"], "2000-01-01T08:00:00+00:00", "2000-01-01T08:00:00+00:00")
    assert [n["id"] for n in _client().get("/api/notes/due").json()["notes"]] == [note["id"]]
    assert _client().post(f"/api/notes/{note['id']}/snooze", json={"until": "hour"}).status_code == 200
    assert _client().get("/api/notes/due").json()["notes"] == []
    note_store.set_remind_at(note["id"], "2000-01-01T08:00:00+00:00", "2000-01-01T08:00:00+00:00")
    assert _client().post(f"/api/notes/{note['id']}/done").json()["note"]["done_at"] is not None
    assert _client().get("/api/notes/due").json()["notes"] == []
    assert _client().post(f"/api/notes/{note['id']}/snooze", json={"until": "tomorrow"}).status_code == 409
    assert _client().post("/api/notes/99/done").status_code == 404
    assert _client().post(f"/api/notes/{note['id']}/snooze", json={"until": "week"}).status_code == 422


def test_undo_removes_the_note_and_an_issue_note_s_issue(world):
    note = _post(kind="issue", text="Cache bug", repo="alpha").json()["note"]
    assert _client().delete(f"/api/notes/{note['id']}").status_code == 200
    assert _client().get("/api/notes").json()["notes"] == [] and store.list_issues() == []
    assert _client().delete(f"/api/notes/{note['id']}").status_code == 404


def test_every_note_write_refuses_a_remote_device_and_stores_nothing(world):
    note = _post(text="x").json()["note"]
    remote = _remote_client()
    assert remote.post("/api/notes", json={"text": "y"}).status_code == 403
    assert remote.delete(f"/api/notes/{note['id']}").status_code == 403
    assert remote.post(f"/api/notes/{note['id']}/done").status_code == 403
    assert remote.post(f"/api/notes/{note['id']}/snooze", json={"until": "hour"}).status_code == 403
    assert [n["id"] for n in _client().get("/api/notes").json()["notes"]] == [note["id"]]
    assert remote.get("/api/notes").status_code == 200 and remote.get("/api/notes/due").status_code == 200


def test_a_note_is_edited_in_place_and_a_remote_device_cannot(world):
    note = _post(text="first").json()["note"]
    resp = _client().patch(f"/api/notes/{note['id']}", json={"text": "second", "next_action": "call"})
    assert resp.status_code == 200
    assert (resp.json()["note"]["text"], resp.json()["note"]["next_action"]) == ("second", "call")
    assert _client().patch("/api/notes/999", json={"text": "x"}).status_code == 404
    assert _client().patch(f"/api/notes/{note['id']}", json={"text": " "}).status_code == 422
    assert _remote_client().patch(f"/api/notes/{note['id']}", json={"text": "hack"}).status_code == 403
    assert _client().get("/api/notes").json()["notes"][0]["text"] == "second"
