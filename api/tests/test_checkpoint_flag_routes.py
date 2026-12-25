"""Flagging a row of a session's checkpoint history over HTTP, with a transcript fixture."""

from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.core.linked_issue import IssueRef
from app.repositories import (
    checkpoint_flag_store as flags, linked_issue_store, message_flag_store, session_log_store as store,
)
from app.repositories.db import paths, snapshot
from app.services import checkpoint_flag_service, follow_up_service
from app.services.errors import InvalidInput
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


def _flag(checkpoint_id=None, started=False, **extra):
    body = {"started": started, "kind": "fix-later", **extra}
    if checkpoint_id is not None:
        body["checkpoint_id"] = checkpoint_id
    return _client().post(f"/api/sessions/{SID}/checkpoint-flags", json=body)


def test_flagging_a_checkpoint_keeps_a_capped_excerpt_and_the_note(world):
    cp = _checkpoint()
    resp = _flag(cp["id"], note=" worth a look ")
    assert resp.status_code == 201
    flag = resp.json()["flag"]
    assert (flag["checkpoint_id"], flag["row_kind"], flag["note"], flag["row_at"]) == (cp["id"], "checkpoint", "worth a look", NOW)
    assert len(flag["excerpt"]) == 280
    assert (flag["follow_up_kind"], flag["follow_up_status"], flag["follow_up_title"]) == (
        "fix-later", "waiting", "worth a look")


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
    assert [f["note"] for f in store.list_follow_ups()] == [""]


def test_a_note_of_500_characters_is_saved_whole(world):
    cp = _checkpoint()
    resp = _flag(cp["id"], note="x" * 500)
    assert resp.status_code == 201
    assert resp.json()["follow_up"]["note"] == "x" * 500 and resp.json()["github"] is None


def test_a_note_over_twenty_thousand_characters_is_refused_and_nothing_is_saved(world):
    assert _flag(started=True, note="x" * 20_001).status_code == 422
    assert flags.list_flags(SID) == [] and store.list_follow_ups() == []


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
    resp = _client().post("/api/sessions/mock-nope/checkpoint-flags", json={"started": True, "kind": "bookmark"})
    assert resp.status_code == 404


def test_the_request_cannot_carry_the_text(world):
    cp = _checkpoint()
    assert _flag(cp["id"], excerpt="forged").status_code == 422


def test_the_kind_is_required_over_http_and_a_handover_kind_is_refused(world):
    url = f"/api/sessions/{SID}/checkpoint-flags"
    assert _client().post(url, json={"started": True}).status_code == 422
    assert _flag(started=True, kind="handover").status_code == 422
    assert flags.list_flags(SID) == []
    assert _flag(started=True, kind="bookmark").json()["flag"]["follow_up_kind"] == "bookmark"


def test_a_row_can_be_flagged_as_a_bookmark_and_an_unknown_kind_is_refused(world):
    cp = _checkpoint()
    with pytest.raises(InvalidInput):
        checkpoint_flag_service.flag_row(SID, cp["id"], False, "handover")
    assert flags.list_flags(SID) == [] and store.list_follow_ups() == []

    flag = checkpoint_flag_service.flag_row(SID, cp["id"], False, kind="bookmark")["flag"]

    assert (flag["follow_up_kind"], flag["follow_up_status"]) == ("bookmark", "waiting")
    assert flag["follow_up_title"] == "Fixed the parser. " * 4 + "Fixed th"


def test_the_list_carries_each_flags_follow_up(world):
    cp = _checkpoint()
    first = _flag(cp["id"]).json()["flag"]
    follow_up_service.mark_done(first["follow_up_id"])
    listed = _client().get(f"/api/sessions/{SID}/checkpoint-flags").json()["flags"]
    assert [(f["follow_up_id"], f["follow_up_status"]) for f in listed] == [(first["follow_up_id"], "done")]


def test_each_flag_carries_the_linked_issues_of_its_follow_up(world):
    with_issues = _flag(_checkpoint()["id"]).json()["flag"]
    assert with_issues["issues"] == []
    _flag(started=True)
    for number in (9, 2):
        linked_issue_store.add(
            with_issues["follow_up_id"], IssueRef("github", "github.com", "alice/mock-app", number), NOW
        )

    resp = _client().get(f"/api/sessions/{SID}/checkpoint-flags")

    listed = {f["follow_up_id"]: [i["number"] for i in f["issues"]] for f in resp.json()["flags"]}
    assert listed.pop(with_issues["follow_up_id"]) == [9, 2] and list(listed.values()) == [[]]
    assert "issue_url" not in resp.text


def test_the_checkpoints_route_is_unchanged_by_a_flag(world):
    cp = _checkpoint()
    before = _client().get(f"/api/sessions/{SID}/checkpoints").json()
    _flag(cp["id"])
    assert _client().get(f"/api/sessions/{SID}/checkpoints").json() == before


def test_editing_the_note_takes_a_long_one(world):
    flag = _flag(started=True, note="a").json()["flag"]
    url = f"/api/checkpoint-flags/{flag['id']}"
    assert _client().patch(url, json={"note": "x" * 500}).json()["flag"]["note"] == "x" * 500
    assert _client().patch(url, json={"note": "x" * 20_001}).status_code == 422
    assert _client().patch("/api/checkpoint-flags/999", json={"note": "b"}).status_code == 404
    assert store.get_follow_up(flag["follow_up_id"])["note"] == "x" * 500


def test_every_checkpoint_flag_write_refuses_a_remote_device_and_stores_nothing(world):
    cp = _checkpoint()
    stored = flags.create_flag(flags.NewCheckpointFlag(SID, None, NOW, "x"), store.NewFollowUp("fix-later", "x"), NOW)[1]
    remote = _remote_client()
    assert remote.post(f"/api/sessions/{SID}/checkpoint-flags", json={"checkpoint_id": cp["id"], "kind": "bookmark"}).status_code == 403
    assert remote.patch(f"/api/checkpoint-flags/{stored['id']}", json={"note": "n"}).status_code == 403
    assert flags.list_flags(SID) == [stored] and len(store.list_follow_ups()) == 1
    assert remote.get(f"/api/sessions/{SID}/checkpoint-flags").status_code == 200


# --- counts, naming and evidence ------------------------------------------------------------------

def test_the_flag_count_is_three_for_one_checkpoint_and_two_messages(world):
    cp = _checkpoint()
    _flag(cp["id"])
    for index in (0, 1):
        assert _client().post(f"/api/sessions/{SID}/message-flags", json={"index": index, "kind": "bookmark"}).status_code == 201
    assert store.open_flag_counts([SID]) == {SID: 3}
    cards = {c["session_id"]: c for c in _client().get("/api/timeline").json()["cards"]}
    assert cards[SID]["flag_count"] == 3


def test_a_done_follow_up_keeps_the_flag_counted(world):
    flag = _flag(started=True).json()["flag"]
    assert store.open_flag_counts([SID]) == {SID: 1}
    follow_up_service.mark_done(flag["follow_up_id"])
    assert store.open_flag_counts([SID]) == {SID: 1}


def test_the_follow_up_of_a_checkpoint_flag_lists_the_row(world):
    cp = _checkpoint()
    flag = _flag(cp["id"], note="cp note").json()["flag"]
    item = follow_up_service.get_follow_up(flag["follow_up_id"])["flags"][0]
    assert set(item) == {
        "type", "flag_id", "session_id", "checkpoint_id", "row_kind", "row_at", "excerpt", "note",
        "flagged_at", "session_title", "session_deleted",
    }
    assert (item["flag_id"], item["checkpoint_id"], item["row_kind"]) == (flag["id"], cp["id"], "checkpoint")
    assert item["session_deleted"] is False and item["session_title"]


def test_the_flag_of_a_deleted_session_keeps_its_text_and_is_marked_deleted(world):
    flag = _flag(started=True).json()["flag"]
    next((world / "projects").rglob(f"{SID}.jsonl")).unlink()
    snapshot.refresh()
    store.purge_session(SID)
    item = follow_up_service.get_follow_up(flag["follow_up_id"])["flags"][0]
    assert item["session_deleted"] is True and item["excerpt"].startswith("why does the parser")
    assert item["row_kind"] == "started"
    assert len(message_flag_store.list_flags(SID)) == 0 and len(flags.list_flags(SID)) == 1


def test_a_checkpoint_flag_saves_the_linked_issues_in_its_flag_and_follow_up(world):
    links = ["https://github.com/alice/mock-app/issues/3", "https://gitlab.example.com/alice/mock-app/-/issues/4"]

    resp = _flag(_checkpoint()["id"], issue_links=links)

    assert resp.status_code == 201
    for carrier in (resp.json()["flag"], resp.json()["follow_up"]):
        assert [issue["url"] for issue in carrier["issues"]] == links


@pytest.mark.parametrize("links", [
    ["https://github.com/alice/mock-app/pull/5"],
    ["https://github.com/alice/mock-app/issues/3", "https://github.com/alice/mock-app/issues/3"],
])
def test_a_checkpoint_flag_with_a_bad_or_doubled_link_saves_nothing(world, links):
    resp = _flag(_checkpoint()["id"], issue_links=links)

    assert resp.status_code == 422 and resp.json()["detail"]
    assert flags.list_flags(SID) == [] and store.list_follow_ups() == []
