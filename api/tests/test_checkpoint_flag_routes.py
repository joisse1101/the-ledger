"""Flagging a row of a session's checkpoint history over HTTP, with a transcript fixture."""

from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.repositories import checkpoint_flag_store as flags, message_flag_store, session_log_store as store
from app.repositories.db import paths, snapshot
from app.services import session_log_service
from test_api_data import TOKEN, _client, _remote_client, _use_live

SID = "mock-a"
STAMP = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
NOW = "2024-01-01T10:00:00+00:00"


def _entry(kind, uuid, content):
    return {"type": kind, "uuid": uuid, "timestamp": STAMP, "cwd": "/h/alpha", "sessionId": SID, "message": {"content": content}}


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path("/h/alpha") / f"{SID}.jsonl", [
        _entry("user", "mock-u1", "why does the parser fail on empty input"),
        _entry("assistant", "mock-a1", [{"type": "text", "text": "I will look at the parser."}]),
    ])
    snapshot.refresh()
    _use_live(monkeypatch, [])
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return isolated_db


def _checkpoint(summary="Fixed the parser. " * 30, source="ledger", state="ok", session=SID):
    return store.add_checkpoint(session, NOW, summary, source, state, None, "")


def _issue(title="Existing", status=None):
    issue = store.create_issue("issue", title, "", "", NOW)
    if status:
        store.update_issue(issue["id"], NOW, status, None)
    return issue


def _flag(checkpoint_id=None, started=False, **extra):
    body = {"started": started, **extra}
    if checkpoint_id is not None:
        body["checkpoint_id"] = checkpoint_id
    return _client().post(f"/api/sessions/{SID}/checkpoint-flags", json=body)


def test_flagging_a_checkpoint_keeps_a_capped_excerpt_and_the_note(world):
    cp = _checkpoint()
    resp = _flag(cp["id"], note=" worth a look ")
    assert resp.status_code == 201
    flag = resp.json()["flag"]
    assert (flag["checkpoint_id"], flag["row_kind"], flag["note"], flag["row_at"]) == (cp["id"], "checkpoint", "worth a look", NOW)
    assert len(flag["excerpt"]) == 280 and flag["issue_id"] is None and flag["issue_title"] is None


def test_a_note_the_session_wrote_is_flagged_like_a_checkpoint(world):
    cp = _checkpoint("Decided to keep the loop.", source="session")
    assert _flag(cp["id"]).status_code == 201


def test_the_started_row_is_flagged_with_the_first_prompt_and_only_once(world):
    resp = _flag(started=True, note="where it began")
    assert resp.status_code == 201
    flag = resp.json()["flag"]
    assert (flag["checkpoint_id"], flag["row_kind"]) == (None, "started")
    assert flag["excerpt"] == "why does the parser fail on empty input" and flag["row_at"]
    assert _flag(started=True).status_code == 409


def test_a_second_flag_on_a_checkpoint_is_a_conflict(world):
    cp = _checkpoint()
    assert _flag(cp["id"]).status_code == 201
    assert _flag(cp["id"], note="again").status_code == 409
    assert [f["note"] for f in flags.list_flags(SID)] == [""]


def test_a_note_of_141_characters_is_refused_and_nothing_is_saved(world):
    cp = _checkpoint()
    assert _flag(cp["id"], note="x" * 141).status_code == 422
    assert flags.list_flags(SID) == []
    assert _flag(cp["id"], note="x" * 140).status_code == 201


def test_a_flag_needs_exactly_one_row_a_known_checkpoint_and_a_summary(world):
    cp = _checkpoint()
    failed = _checkpoint("", state="failed")
    other = _checkpoint(session="mock-other")
    assert _flag().status_code == 422
    assert _flag(cp["id"], started=True).status_code == 422
    assert _flag(9999).status_code == 404
    assert _flag(other["id"]).status_code == 404  # a checkpoint of another session
    assert _flag(failed["id"]).status_code == 422
    assert flags.list_flags(SID) == []


def test_flagging_the_started_row_of_an_unknown_session_is_404(world):
    resp = _client().post("/api/sessions/mock-nope/checkpoint-flags", json={"started": True})
    assert resp.status_code == 404


def test_the_request_cannot_carry_the_text(world):
    cp = _checkpoint()
    assert _flag(cp["id"], excerpt="forged").status_code == 422


def test_the_list_carries_each_flags_issue_chip(world):
    cp, other = _checkpoint(), _checkpoint("Second")
    issue = _issue("Parser bug", status="written")
    first = _flag(cp["id"]).json()["flag"]
    _flag(other["id"])
    _client().put(f"/api/checkpoint-flags/{first['id']}/issue", json={"issue_id": issue["id"]})
    listed = {f["id"]: f for f in _client().get(f"/api/sessions/{SID}/checkpoint-flags").json()["flags"]}
    assert len(listed) == 2
    assert (listed[first["id"]]["issue_id"], listed[first["id"]]["issue_title"], listed[first["id"]]["issue_status"]) == (
        issue["id"], "Parser bug", "written")
    chipless = next(f for f in listed.values() if f["id"] != first["id"])
    assert chipless["issue_id"] is None and chipless["issue_status"] is None


def test_the_checkpoints_route_is_unchanged_by_a_flag(world):
    cp = _checkpoint()
    before = _client().get(f"/api/sessions/{SID}/checkpoints").json()
    _flag(cp["id"])
    assert _client().get(f"/api/sessions/{SID}/checkpoints").json() == before


def test_editing_the_note_is_limited_to_140_characters(world):
    flag = _flag(started=True, note="a").json()["flag"]
    assert _client().patch(f"/api/checkpoint-flags/{flag['id']}", json={"note": "b"}).json()["flag"]["note"] == "b"
    assert _client().patch(f"/api/checkpoint-flags/{flag['id']}", json={"note": "x" * 141}).status_code == 422
    assert _client().patch("/api/checkpoint-flags/999", json={"note": "b"}).status_code == 404
    assert flags.get_flag(flag["id"])["note"] == "b"


def test_unflagging_drops_the_evidence_and_keeps_the_issue(world):
    cp = _checkpoint()
    issue = _issue()
    flag = _flag(cp["id"]).json()["flag"]
    _client().put(f"/api/checkpoint-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    assert _client().get("/api/issues").json()["issues"][0]["evidence_count"] == 1
    assert _client().delete(f"/api/checkpoint-flags/{flag['id']}").json() == {"deleted": flag["id"]}
    listed = _client().get("/api/issues").json()["issues"]
    assert [i["id"] for i in listed] == [issue["id"]] and listed[0]["evidence_count"] == 0
    assert _client().delete(f"/api/checkpoint-flags/{flag['id']}").status_code == 404


def test_tagging_starts_the_evidence_note_as_the_flag_note_and_allows_a_closed_issue(world):
    issue = _issue(status="closed")
    flag = _flag(started=True, note="why it matters").json()["flag"]
    resp = _client().put(f"/api/checkpoint-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    assert resp.status_code == 200 and resp.json()["flag"]["evidence_note"] == "why it matters"
    assert resp.json()["flag"]["issue_status"] == "closed"
    resp = _client().put(f"/api/checkpoint-flags/{flag['id']}/issue", json={"issue_id": issue["id"], "evidence_note": "own"})
    assert resp.json()["flag"]["evidence_note"] == "own"


def test_changing_the_issue_moves_the_evidence_and_untagging_keeps_the_flag(world):
    first, second = _issue("A"), _issue("B")
    flag = _flag(started=True).json()["flag"]

    def put(issue):
        return _client().put(f"/api/checkpoint-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})

    put(first)
    assert put(second).json()["flag"]["issue_id"] == second["id"]
    counts = {i["id"]: i["evidence_count"] for i in _client().get("/api/issues").json()["issues"]}
    assert counts == {first["id"]: 0, second["id"]: 1}
    resp = _client().delete(f"/api/checkpoint-flags/{flag['id']}/issue")
    assert resp.json()["flag"]["issue_id"] is None and resp.json()["flag"]["evidence_note"] == ""
    assert len(flags.list_flags(SID)) == 1


def test_tagging_refuses_an_unknown_issue_or_flag(world):
    flag = _flag(started=True).json()["flag"]
    assert _client().put(f"/api/checkpoint-flags/{flag['id']}/issue", json={"issue_id": 999}).status_code == 404
    assert flags.get_flag(flag["id"])["issue_id"] is None
    assert _client().put("/api/checkpoint-flags/999/issue", json={"issue_id": _issue()["id"]}).status_code == 404
    assert _client().delete("/api/checkpoint-flags/999/issue").status_code == 404


def test_raising_an_issue_opens_it_links_the_session_and_tags_the_flag_without_gh(world, monkeypatch):
    from app.services import issue_service

    class Boom:
        def create_issue(self, *args):
            raise AssertionError("gh must not run")

    monkeypatch.setattr(issue_service, "cli", Boom())
    cp = _checkpoint()
    flag = _flag(cp["id"], note="the cause").json()["flag"]
    resp = _client().post(f"/api/checkpoint-flags/{flag['id']}/raise-issue", json={"title": " Parser fails "})
    assert resp.status_code == 201
    body = resp.json()
    issue = body["issue"]
    assert (issue["title"], issue["status"], issue["issue_url"], issue["found_in"]) == ("Parser fails", "open", "", SID)
    assert body["flag"]["issue_id"] == issue["id"] and body["flag"]["evidence_note"] == "the cause"
    assert issue["evidence_count"] == 1 and issue["evidence"][0]["checkpoint_id"] == cp["id"]


def test_raising_an_issue_needs_a_title_and_a_known_flag(world):
    flag = _flag(started=True).json()["flag"]
    assert _client().post(f"/api/checkpoint-flags/{flag['id']}/raise-issue", json={"title": "  "}).status_code == 422
    assert _client().post("/api/checkpoint-flags/999/raise-issue", json={"title": "T"}).status_code == 404
    assert store.list_issues() == []


def test_every_checkpoint_flag_write_refuses_a_remote_device_and_stores_nothing(world):
    cp = _checkpoint()
    issue = _issue()
    stored = flags.create_flag(flags.NewCheckpointFlag(SID, None, NOW, "x", ""), NOW)
    remote = _remote_client()
    assert remote.post(f"/api/sessions/{SID}/checkpoint-flags", json={"checkpoint_id": cp["id"]}).status_code == 403
    assert remote.patch(f"/api/checkpoint-flags/{stored['id']}", json={"note": "n"}).status_code == 403
    assert remote.delete(f"/api/checkpoint-flags/{stored['id']}").status_code == 403
    assert remote.put(f"/api/checkpoint-flags/{stored['id']}/issue", json={"issue_id": issue["id"]}).status_code == 403
    assert remote.delete(f"/api/checkpoint-flags/{stored['id']}/issue").status_code == 403
    assert remote.post(f"/api/checkpoint-flags/{stored['id']}/raise-issue", json={"title": "T"}).status_code == 403
    assert flags.list_flags(SID) == [stored] and len(store.list_issues()) == 1
    assert remote.get(f"/api/sessions/{SID}/checkpoint-flags").status_code == 200


# --- counts, naming and evidence ------------------------------------------------------------------

def test_the_flag_count_is_three_for_one_checkpoint_and_two_messages(world):
    cp = _checkpoint()
    _flag(cp["id"])
    for index in (0, 1):
        assert _client().post(f"/api/sessions/{SID}/message-flags", json={"index": index, "ending": "bookmark"}).status_code == 201
    assert store.open_flag_counts([SID]) == {SID: 3}
    cards = {c["session_id"]: c for c in _client().get("/api/timeline").json()["cards"]}
    assert cards[SID]["flag_count"] == 3


def test_an_issue_raised_from_a_flag_is_not_counted_twice_and_a_resolved_issue_keeps_the_flag_counted(world):
    flag = _flag(started=True).json()["flag"]
    issue = _client().post(f"/api/checkpoint-flags/{flag['id']}/raise-issue", json={"title": "T"}).json()["issue"]
    assert store.open_flag_counts([SID]) == {SID: 1}
    store.update_issue(issue["id"], NOW, "closed", None)
    assert store.open_flag_counts([SID]) == {SID: 1}


def test_the_card_names_the_issue_a_checkpoint_flag_is_evidence_for(world):
    issue = _issue("Parser bug")
    flag = _flag(started=True).json()["flag"]
    _client().put(f"/api/checkpoint-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    assert store.latest_issues([SID])[SID] == {"id": issue["id"], "title": "Parser bug", "status": issue["status"]}


def test_evidence_lists_both_kinds_oldest_added_first_with_the_checkpoint_fields(world):
    issue = _issue()
    cp = _checkpoint()
    checkpoint_flag = _flag(cp["id"], note="cp note").json()["flag"]
    message_flag = _client().post(
        f"/api/sessions/{SID}/message-flags", json={"index": 0, "ending": "bookmark", "note": "msg note"}
    ).json()["flag"]
    _client().put(f"/api/message-flags/{message_flag['id']}/issue", json={"issue_id": issue["id"]})
    _client().put(f"/api/checkpoint-flags/{checkpoint_flag['id']}/issue", json={"issue_id": issue["id"]})
    listed = _client().get("/api/issues").json()["issues"][0]
    assert listed["evidence_count"] == 2
    assert [item["type"] for item in listed["evidence"]] == ["message", "checkpoint"]
    item = listed["evidence"][1]
    assert set(item) == {
        "type", "flag_id", "session_id", "checkpoint_id", "row_kind", "row_at", "excerpt", "note",
        "evidence_note", "flagged_at", "added_at", "session_title", "session_deleted",
    }
    assert (item["flag_id"], item["checkpoint_id"], item["row_kind"], item["note"]) == (
        checkpoint_flag["id"], cp["id"], "checkpoint", "cp note")
    assert item["session_deleted"] is False and item["session_title"]


def test_evidence_of_a_deleted_session_keeps_its_text_and_is_marked_deleted(world):
    issue = _issue()
    flag = _flag(started=True).json()["flag"]
    _client().put(f"/api/checkpoint-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    next((world / "projects").rglob(f"{SID}.jsonl")).unlink()
    snapshot.refresh()
    store.purge_session(SID)
    item = session_log_service.list_issues()[0]["evidence"][0]
    assert item["session_deleted"] is True and item["excerpt"].startswith("why does the parser")
    assert item["row_kind"] == "started"
    assert len(message_flag_store.list_flags(SID)) == 0 and len(flags.list_flags(SID)) == 1
