"""Notes over HTTP: local-only writes, the due list, the removed Issue type, session history and a follow-up's notes."""

from datetime import date, timedelta

import pytest

from app import deps
from app.repositories import session_log_store as store
from app.repositories.db import connection, paths, snapshot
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
    assert (note["kind"], note["session_id"], note["follow_up_id"], note["remind_at"]) == ("thought", None, None, None)


def test_empty_text_and_a_bad_day_are_refused_as_invalid(world):
    assert _post(text=" ").status_code == 422
    assert _post(text="x", remind_on="not-a-day").status_code == 422
    assert _client().get("/api/notes").json()["notes"] == []


def test_a_past_reminder_is_refused_and_today_is_allowed(world):
    assert _post(text="x", remind_on=(date.today() - timedelta(days=1)).isoformat()).status_code == 422
    assert _post(text="x", remind_on=date.today().isoformat()).status_code == 201


def test_an_unknown_session_is_404(world):
    assert _post(text="x", session_id="mock-none").status_code == 404


def test_an_issue_note_and_the_old_fields_are_refused_and_nothing_is_saved(world):
    assert _post(kind="issue", text="Cache bug").status_code == 422
    assert _post(text="x", issue_id=1).status_code == 422
    assert _post(text="x", repo="alpha").status_code == 422
    note = _post(text="kept").json()["note"]
    for change in ({"kind": "issue"}, {"issue_id": 1}, {"repo": "alpha"}):
        assert _client().patch(f"/api/notes/{note['id']}", json=change).status_code == 422
    assert [n["text"] for n in _client().get("/api/notes").json()["notes"]] == ["kept"]
    assert store.list_follow_ups() == []


def test_a_session_note_shows_in_the_session_history_list(world):
    saved = _post(kind="log", text="tried the fix", session_id=SID).json()["note"]
    _post(text="elsewhere")
    listed = _client().get("/api/notes", params={"session_id": SID}).json()["notes"]
    assert [n["id"] for n in listed] == [saved["id"]]


def test_notes_are_listed_by_the_follow_up_they_were_tagged_to_before_the_upgrade(world):
    follow_up = store.create_follow_up(
        store.NewFollowUp("fix-later", "Parser"), store.NewEvent("flagged", "you"), "2024-01-01T10:00:00+00:00"
    )
    tagged = _post(text="one", next_action="check").json()["note"]
    _post(text="other")
    with connection.connect_history() as conn:  # only the upgrade writes this column
        conn.execute("UPDATE notes SET follow_up_id = ? WHERE id = ?", (follow_up["id"], tagged["id"]))

    listed = _client().get("/api/notes", params={"follow_up_id": follow_up["id"]}).json()["notes"]

    assert [(n["id"], n["next_action"]) for n in listed] == [(tagged["id"], "check")]
    got = _client().get(f"/api/follow-ups/{follow_up['id']}").json()["follow_up"]
    assert [n["id"] for n in got["notes"]] == [tagged["id"]]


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


def test_undo_removes_the_note(world):
    note = _post(text="Cache bug").json()["note"]
    assert _client().delete(f"/api/notes/{note['id']}").status_code == 200
    assert _client().get("/api/notes").json()["notes"] == []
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


def test_a_flagged_note_saves_the_linked_issues_of_both_hosts(world):
    note = _post(text="Retry the upload").json()["note"]
    links = ["https://github.com/alice/mock-app/issues/3", "https://gitlab.example.com/alice/mock-app/-/issues/4"]

    resp = _client().post(f"/api/notes/{note['id']}/flag", json={"kind": "fix-later", "issue_links": links})

    assert resp.status_code == 201
    assert [issue["url"] for issue in resp.json()["follow_up"]["issues"]] == links


@pytest.mark.parametrize("links", [
    ["https://github.com/alice/mock-app/pull/5"],
    ["https://github.com/alice/mock-app/issues/3", "https://github.com/alice/mock-app/issues/3"],
])
def test_a_note_flag_with_a_bad_or_doubled_link_saves_no_flag_and_no_follow_up(world, links):
    note = _post(text="Retry the upload").json()["note"]

    resp = _client().post(f"/api/notes/{note['id']}/flag", json={"kind": "bookmark", "issue_links": links})

    assert resp.status_code == 422 and resp.json()["detail"]
    assert store.list_follow_ups() == []
    assert _client().get("/api/notes").json()["notes"][0]["flag_follow_up"] is None
