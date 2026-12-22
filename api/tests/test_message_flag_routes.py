"""Reading a session's messages and flagging them, over HTTP with a transcript fixture and a fake `gh`."""

import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.repo_targets import RepoTarget
from app.repositories import message_flag_store as flags, session_log_store as store
from app.repositories.db import paths, snapshot
from app.services import issue_service, message_flag_service, repo_target_service, session_log_service
from test_api_data import TOKEN, _client, _remote_client, _use_live

SID = "mock-a"
URL = "https://example.com/acme/app/issues/7"
STAMP = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")


class FakeCli:
    def __init__(self):
        self.calls = []
        self.url = URL

    def create_issue(self, folder, title, body):
        self.calls.append((folder, title, body))
        return self.url


def _entry(kind, uuid, content, ts=STAMP):
    return {"type": kind, "uuid": uuid, "timestamp": ts, "cwd": "/h/alpha", "sessionId": SID, "message": {"content": content}}


def _lines():
    """Indexes with tool activity: 0 user text, 1 assistant text, 2 tool call, 3 tool result, 4 assistant text."""
    return [
        _entry("user", "mock-u1", "why does the parser fail on empty input"),
        _entry("assistant", "mock-a1", [
            {"type": "text", "text": "I will look at the parser."},
            {"type": "tool_use", "id": "mock-t1", "name": "Read", "input": {"file": "parser.py"}},
        ]),
        _entry("user", "mock-u2", [{"type": "tool_result", "tool_use_id": "mock-t1", "content": "def parse(): pass"}]),
        _entry("assistant", "mock-a2", [{"type": "text", "text": "The loop never checks for an empty list. " * 30}]),
    ]


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch, tmp_path):
    write_config(isolated_db / "claude.json", {})
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path("/h/alpha") / f"{SID}.jsonl", _lines())
    snapshot.refresh()
    _use_live(monkeypatch, [])
    folder = tmp_path / "work" / "alpha"
    folder.mkdir(parents=True)
    target = RepoTarget("t" * 16, str(folder), "alpha", "project", str(folder))
    monkeypatch.setattr(repo_target_service, "list_targets", lambda: [target])
    cli = FakeCli()
    monkeypatch.setattr(issue_service, "cli", cli)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return cli, target, isolated_db


def _flag(index=0, ending="bookmark", **extra):
    return _client().post(f"/api/sessions/{SID}/message-flags", json={"index": index, "ending": ending, **extra})


def _issue(title="Existing", status=None):
    issue = store.create_issue("issue", title, "", "", "2024-01-01T10:00:00+00:00")
    if status:
        store.update_issue(issue["id"], "2024-01-01T10:00:00+00:00", status, None)
    return issue


def _rows():
    return flags.list_flags(SID), store.list_issues()


def _transcript_path(root):
    return next((root / "projects").rglob(f"{SID}.jsonl"))


# --- 2.1 reading messages -------------------------------------------------------------------------

def test_messages_return_text_and_tool_results_with_their_index(world):
    body = _client().get(f"/api/sessions/{SID}/messages").json()
    assert [(m["index"], m["role"], m["kind"]) for m in body["messages"]] == [
        (0, "user", "text"), (1, "assistant", "text"), (3, "user", "tool_result"), (4, "assistant", "text"),
    ]
    first, second = body["messages"][0], body["messages"][1]
    assert first["text"] == "why does the parser fail on empty input" and first["time"] == STAMP and first["flag"] is None
    assert (first["entry_uuid"], first["block_position"]) == ("mock-u1", 0)
    assert (second["entry_uuid"], second["block_position"]) == ("mock-a1", 0)
    assert body["has_more"] is False and body["next_offset"] == 5


def test_messages_page_by_offset_and_limit_and_say_more_follow(world):
    page = _client().get(f"/api/sessions/{SID}/messages?limit=2").json()
    assert [m["index"] for m in page["messages"]] == [0, 1] and page["has_more"] is True and page["next_offset"] == 2
    rest = _client().get(f"/api/sessions/{SID}/messages?offset={page['next_offset']}&limit=2").json()
    assert [m["index"] for m in rest["messages"]] == [3] and rest["has_more"] is True  # index 2 is a tool call
    last = _client().get(f"/api/sessions/{SID}/messages?offset=4&limit=2").json()
    assert [m["index"] for m in last["messages"]] == [4] and last["has_more"] is False


def test_messages_refuse_a_bad_page(world):
    assert _client().get(f"/api/sessions/{SID}/messages?limit=0").status_code == 422
    assert _client().get(f"/api/sessions/{SID}/messages?offset=-1").status_code == 422


def test_messages_of_a_gone_transcript_or_an_unknown_session_are_404(world):
    _transcript_path(world[2]).unlink()
    assert _client().get(f"/api/sessions/{SID}/messages").status_code == 404
    assert _client().get("/api/sessions/mock-nope/messages").status_code == 404


def test_a_flagged_message_carries_its_flag_and_issue(world):
    issue = _issue("Parser bug")
    flag = _flag(1, note="odd").json()["flag"]
    _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    messages = {m["index"]: m for m in _client().get(f"/api/sessions/{SID}/messages").json()["messages"]}
    assert messages[0]["flag"] is None
    assert messages[1]["flag"]["id"] == flag["id"] and messages[1]["flag"]["issue_id"] == issue["id"]
    assert messages[1]["flag"]["issue_title"] == "Parser bug" and messages[1]["flag"]["note"] == "odd"
    # The pressed-flag panel words the issue's status and repo and the time the flag was raised.
    assert messages[1]["flag"]["issue_status"] == "open" and messages[1]["flag"]["flagged_at"]
    assert "issue_repo" in messages[1]["flag"]


# --- 2.2 / 2.3 flagging ---------------------------------------------------------------------------

def test_a_bookmark_keeps_the_flag_with_a_capped_excerpt_and_makes_no_issue(world):
    cli = world[0]
    resp = _flag(4, note=" check this ")
    assert resp.status_code == 201 and resp.json()["issue"] is None
    saved, issues = _rows()
    assert len(saved) == 1 and issues == [] and cli.calls == []
    row = saved[0]
    assert (row["entry_uuid"], row["block_position"], row["message_index"]) == ("mock-a2", 0, 4)
    assert len(row["excerpt"]) == 400 and row["note"] == "check this" and row["issue_id"] is None


def test_the_second_message_of_an_entry_has_block_position_one(world, write_transcript):
    write_transcript(_transcript_path(world[2]), [_entry("assistant", "mock-x", [
        {"type": "text", "text": "first block"}, {"type": "text", "text": "second block"},
    ])])
    assert _flag(1).status_code == 201
    saved = flags.list_flags(SID)[0]
    assert (saved["entry_uuid"], saved["block_position"]) == ("mock-x", 1)


def test_the_prompt_ending_saves_only_the_flag(world):
    assert _flag(0, ending="prompt").status_code == 201
    assert len(flags.list_flags(SID)) == 1 and store.list_issues() == []


def test_a_second_flag_on_a_message_is_a_conflict_and_changes_nothing(world):
    assert _flag(0).status_code == 201
    assert _flag(0, ending="prompt", note="again").status_code == 409
    assert [f["note"] for f in flags.list_flags(SID)] == [""]


def test_an_unknown_or_tool_call_message_cannot_be_flagged(world):
    assert _flag(99).status_code == 404
    assert _flag(2).status_code == 422
    assert flags.list_flags(SID) == []


def test_flagging_an_unknown_session_is_404(world):
    resp = _client().post("/api/sessions/mock-nope/message-flags", json={"index": 0, "ending": "bookmark"})
    assert resp.status_code == 404


def test_the_request_cannot_carry_the_text(world):
    assert _flag(0, excerpt="forged").status_code == 422


def test_the_request_has_no_tag_because_a_message_flag_stores_none(world):
    assert _flag(0, tag="issue").status_code == 422


def test_the_issue_ending_creates_the_repo_issue_then_saves_issue_link_and_flag(world):
    cli, target, _ = world
    resp = _flag(1, ending="issue", target_id=target.id, title=" Parser fails ", body="Body", note="n")
    assert resp.status_code == 201
    body = resp.json()
    assert cli.calls == [(target.path, "Parser fails", "Body")]
    issue = body["issue"]
    assert (issue["status"], issue["issue_url"], issue["repo"], issue["found_in"]) == ("written", URL, "alpha", SID)
    assert body["flag"]["issue_id"] == issue["id"] and body["flag"]["issue_title"] == "Parser fails"
    assert issue["evidence_count"] == 1 and issue["evidence"][0]["message_index"] == 1


def test_a_failed_cli_is_a_conflict_and_saves_nothing(world):
    cli, target, _ = world
    cli.url = None
    resp = _flag(1, ending="issue", target_id=target.id, title="T")
    assert resp.status_code == 409 and "GitHub CLI" in resp.json()["detail"]
    assert _rows() == ([], [])
    cli.url = URL  # the same request can be sent again
    assert _flag(1, ending="issue", target_id=target.id, title="T").status_code == 201


def test_the_issue_ending_refuses_a_blank_title_an_unknown_target_and_a_flagged_message_before_the_cli(world):
    cli, target, _ = world
    assert _flag(1, ending="issue", target_id=target.id, title=" ").status_code == 422
    assert _flag(1, ending="issue", target_id="nope", title="T").status_code == 404
    assert _flag(1).status_code == 201
    assert _flag(1, ending="issue", target_id=target.id, title="T").status_code == 409
    assert cli.calls == [] and store.list_issues() == []


def test_a_save_that_fails_after_the_repo_issue_was_created_is_a_conflict_not_an_error(world, monkeypatch):
    _, target, _ = world

    def refuse(*args):
        raise sqlite3.IntegrityError("duplicate")

    monkeypatch.setattr(flags, "create_issue_with_flag", refuse)
    assert _flag(1, ending="issue", target_id=target.id, title="T").status_code == 409


# --- resolving a stored flag ----------------------------------------------------------------------

def _stored(**over):
    base = dict(session_id=SID, entry_uuid="mock-a2", block_position=0, message_index=4, role="assistant",
                kind="text", message_at=None, excerpt="The loop never checks", note="")
    return flags.create_flag(flags.NewMessageFlag(**{**base, **over}), "2024-01-01T10:00:00+00:00")


def test_a_flag_resolves_by_uuid_when_the_transcript_was_rewritten_so_the_index_points_elsewhere(world, write_transcript):
    flag = _stored()
    write_transcript(_transcript_path(world[2]), [_entry("user", "mock-new", "a new first message"), *_lines()])
    found = message_flag_service.resolve(flag)
    assert found.message.uuid == "mock-a2" and found.index == 5


def test_a_flag_without_a_uuid_resolves_by_index_only_while_the_excerpt_matches(world, write_transcript):
    flag = _stored(entry_uuid=None)
    assert message_flag_service.resolve(flag).index == 4
    write_transcript(_transcript_path(world[2]), [_entry("user", "mock-new", "a new first message"), *_lines()])
    assert message_flag_service.resolve(flag) is None


def test_a_flag_whose_message_is_gone_resolves_to_none(world, write_transcript):
    flag = _stored()
    write_transcript(_transcript_path(world[2]), [_entry("user", "mock-only", "nothing else")])
    assert message_flag_service.resolve(flag) is None


# --- 2.4 remove, tag, change, untag ---------------------------------------------------------------

def test_removing_a_flag_keeps_its_issue_and_drops_the_evidence(world):
    issue = _issue()
    flag = _flag(1).json()["flag"]
    _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    assert _client().get("/api/issues").json()["issues"][0]["evidence_count"] == 1
    assert _client().delete(f"/api/message-flags/{flag['id']}").json() == {"deleted": flag["id"]}
    listed = _client().get("/api/issues").json()["issues"]
    assert [i["id"] for i in listed] == [issue["id"]] and listed[0]["evidence"] == [] and listed[0]["evidence_count"] == 0
    assert _client().delete(f"/api/message-flags/{flag['id']}").status_code == 404


def test_tagging_starts_the_evidence_note_as_the_flag_note_and_allows_a_resolved_issue(world):
    issue = _issue(status="closed")
    flag = _flag(1, note="why it matters").json()["flag"]
    resp = _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    assert resp.status_code == 200 and resp.json()["flag"]["evidence_note"] == "why it matters"
    resp = _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"], "evidence_note": "own"})
    assert resp.json()["flag"]["evidence_note"] == "own"


def test_changing_the_issue_moves_the_evidence_and_untagging_keeps_the_flag(world):
    first, second = _issue("A"), _issue("B")
    flag = _flag(1).json()["flag"]

    def put(issue):
        return _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})

    put(first)
    assert put(second).json()["flag"]["issue_id"] == second["id"]
    counts = {i["id"]: i["evidence_count"] for i in _client().get("/api/issues").json()["issues"]}
    assert counts == {first["id"]: 0, second["id"]: 1}
    resp = _client().delete(f"/api/message-flags/{flag['id']}/issue")
    assert resp.json()["flag"]["issue_id"] is None and resp.json()["flag"]["evidence_note"] == ""
    assert len(flags.list_flags(SID)) == 1


def test_tagging_refuses_an_unknown_issue_or_flag(world):
    flag = _flag(1).json()["flag"]
    assert _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": 999}).status_code == 404
    assert flags.get_flag(flag["id"])["issue_id"] is None
    assert _client().put("/api/message-flags/999/issue", json={"issue_id": _issue()["id"]}).status_code == 404
    assert _client().delete("/api/message-flags/999/issue").status_code == 404


# --- 2.6 local only -------------------------------------------------------------------------------

def test_every_flag_write_refuses_a_remote_device_and_stores_nothing(world):
    issue = _issue()
    stored = _stored()
    remote = _remote_client()
    assert remote.post(f"/api/sessions/{SID}/message-flags", json={"index": 0, "ending": "bookmark"}).status_code == 403
    assert remote.delete(f"/api/message-flags/{stored['id']}").status_code == 403
    assert remote.put(f"/api/message-flags/{stored['id']}/issue", json={"issue_id": issue["id"]}).status_code == 403
    assert remote.delete(f"/api/message-flags/{stored['id']}/issue").status_code == 403
    assert remote.post("/api/issues/draft", json={"note": "x", "session_id": SID, "message_index": 0}).status_code == 403
    assert flags.list_flags(SID) == [stored]
    assert remote.get(f"/api/sessions/{SID}/messages").status_code == 200


# --- 2.5 draft over HTTP --------------------------------------------------------------------------

def test_the_draft_names_the_message_when_an_index_is_given(world):
    drafted = _client().post(
        "/api/issues/draft", json={"note": "Loop is wrong.", "session_id": SID, "message_index": 0}
    ).json()
    assert 'User message' in drafted["prompt"] and "why does the parser fail" in drafted["issue_body"]


def test_the_draft_without_an_index_names_no_message_and_a_bad_index_is_refused(world):
    drafted = _client().post("/api/issues/draft", json={"note": "Loop is wrong.", "session_id": SID}).json()
    assert "About the message" not in drafted["prompt"]
    body = {"note": "x", "session_id": SID, "message_index": 99}
    assert _client().post("/api/issues/draft", json=body).status_code == 404
    assert _client().post("/api/issues/draft", json={**body, "message_index": 2}).status_code == 404
    assert _client().post("/api/issues/draft", json={"note": "x", "message_index": 0}).status_code == 422


# --- 2.7 evidence on issues -----------------------------------------------------------------------

def test_an_issue_lists_its_evidence_oldest_first_for_a_live_session(world, monkeypatch):
    from test_session_log_routes import _live

    _use_live(monkeypatch, [_live(SID, "/h/alpha", "idle")])
    issue = _issue()
    first, second = _flag(0, note="first").json()["flag"], _flag(4, note="second").json()["flag"]
    for flag in (second, first):  # tagged in this order, so this is the evidence order
        _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    listed = session_log_service.list_issues()[0]
    assert listed["evidence_count"] == 2
    assert [item["message_index"] for item in listed["evidence"]] == [4, 0]
    item = listed["evidence"][1]
    assert item["type"] == "message" and item["flag_id"] == first["id"] and item["session_id"] == SID
    assert (item["role"], item["kind"], item["message_at"]) == ("user", "text", STAMP)
    assert item["excerpt"].startswith("why does") and item["note"] == "first" and item["evidence_note"] == "first"
    assert item["flagged_at"] and item["session_deleted"] is False


def test_evidence_of_a_deleted_session_keeps_its_text_and_is_marked_deleted(world):
    issue = _issue()
    flag = _flag(0).json()["flag"]
    _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    _transcript_path(world[2]).unlink()
    snapshot.refresh()
    item = _client().get("/api/issues").json()["issues"][0]["evidence"][0]
    assert item["session_deleted"] is True and item["excerpt"].startswith("why does the parser")


def test_an_issue_without_evidence_reports_zero(world):
    issue = session_log_service.create_issue("issue", "Plain")
    assert (issue["evidence"], issue["evidence_count"]) == ([], 0)


def test_messages_page_reports_every_flag_of_the_session_not_only_the_page(world):
    _flag(0)
    _flag(4)
    body = _client().get(f"/api/sessions/{SID}/messages?offset=0&limit=2").json()
    assert body["has_more"] is True
    assert [m["index"] for m in body["messages"] if m["flag"]] == [0]
    assert body["flagged_total"] == 2


def test_evidence_names_the_session_while_it_exists(world):
    issue = _issue()
    flag = _flag(0).json()["flag"]
    _client().put(f"/api/message-flags/{flag['id']}/issue", json={"issue_id": issue["id"]})
    item = _client().get("/api/issues").json()["issues"][0]["evidence"][0]
    assert item["session_deleted"] is False and item["session_title"]
