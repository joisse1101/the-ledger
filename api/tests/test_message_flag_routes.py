"""Reading a session's messages and flagging them, over HTTP with a transcript fixture and a fake `gh`."""

import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.repo_targets import RepoTarget
from app.repositories import linked_issue_store, message_flag_store as flags, session_log_store as store
from app.repositories.db import paths, snapshot
from app.services import follow_up_service, issue_service, message_flag_service, repo_target_service
from test_api_data import TOKEN, _client, _remote_client, _use_live

SID = "mock-a"
URL = "https://github.com/alice/mock-app/issues/7"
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


def _flag(index=0, kind="bookmark", **extra):
    return _client().post(f"/api/sessions/{SID}/message-flags", json={"index": index, "kind": kind, **extra})


def _issue_flag(target_id, title="T", body="", **extra):
    """Flag message 1 as Fix later with a GitHub issue."""
    github_issue = {"target_id": target_id, "title": title, "body": body}
    return _flag(1, kind="fix-later", github_issue=github_issue, **extra)


def _links(carrier):
    return [issue["url"] for issue in carrier["issues"]]


def _rows():
    return flags.list_flags(SID), store.list_follow_ups()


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


def test_a_flagged_message_carries_its_flag_and_follow_up(world):
    flag = _flag(1, note="odd").json()["flag"]
    messages = {m["index"]: m for m in _client().get(f"/api/sessions/{SID}/messages").json()["messages"]}
    assert messages[0]["flag"] is None
    shown = messages[1]["flag"]
    assert shown["id"] == flag["id"] and shown["note"] == "odd" and shown["flagged_at"]
    assert (shown["follow_up_id"], shown["follow_up_kind"], shown["follow_up_status"]) == (
        flag["follow_up_id"], "bookmark", "waiting")


# --- 2.2 / 2.3 flagging ---------------------------------------------------------------------------

def test_a_bookmark_keeps_a_capped_excerpt_and_one_waiting_bookmark(world):
    cli = world[0]
    resp = _flag(4, note=" check this ")
    assert resp.status_code == 201
    saved, follow_ups = _rows()
    assert len(saved) == 1 and len(follow_ups) == 1 and cli.calls == []
    row, follow_up = saved[0], follow_ups[0]
    assert (row["entry_uuid"], row["block_position"], row["message_index"]) == ("mock-a2", 0, 4)
    assert len(row["excerpt"]) == 400 and row["follow_up_id"] == follow_up["id"]
    assert (follow_up["kind"], follow_up["status"], follow_up["title"], follow_up["note"], follow_up["project"]) == (
        "bookmark", "waiting", "check this", "check this", "alpha")
    listed = follow_up_service.get_follow_up(follow_up["id"])
    assert listed["flagged_in"]["session_id"] == SID and listed["flags"][0]["message_index"] == 4


def test_a_flag_without_a_note_is_titled_by_the_first_line_of_the_text(world):
    _flag(0)
    assert store.list_follow_ups()[0]["title"] == "why does the parser fail on empty input"


def test_two_flags_in_one_session_make_two_follow_ups(world):
    _flag(0), _flag(1)
    assert len(store.list_follow_ups()) == 2


def test_the_second_message_of_an_entry_has_block_position_one(world, write_transcript):
    write_transcript(_transcript_path(world[2]), [_entry("assistant", "mock-x", [
        {"type": "text", "text": "first block"}, {"type": "text", "text": "second block"},
    ])])
    assert _flag(1).status_code == 201
    saved = flags.list_flags(SID)[0]
    assert (saved["entry_uuid"], saved["block_position"]) == ("mock-x", 1)


def test_a_fix_later_needs_no_github_issue(world):
    resp = _flag(0, kind="fix-later")
    assert resp.status_code == 201
    follow_up = resp.json()["follow_up"]
    assert (follow_up["kind"], follow_up["status"], follow_up["issues"]) == ("fix-later", "waiting", [])
    assert world[0].calls == []


def test_a_bookmark_with_a_github_issue_is_refused_before_the_cli(world):
    cli, target, _ = world
    resp = _flag(0, github_issue={"target_id": target.id, "title": "T"})
    assert resp.status_code == 422 and cli.calls == [] and _rows() == ([], [])


def test_the_kind_is_required_and_a_handover_kind_is_refused(world):
    assert _client().post(f"/api/sessions/{SID}/message-flags", json={"index": 0}).status_code == 422
    assert _flag(0, kind="handover").status_code == 422
    assert _flag(0, ending="bookmark").status_code == 422
    assert flags.list_flags(SID) == []


def test_a_second_flag_on_a_message_is_a_conflict_and_changes_nothing(world):
    assert _flag(0).status_code == 201
    assert _flag(0, kind="fix-later", note="again").status_code == 409
    assert [f["note"] for f in store.list_follow_ups()] == [""]


def test_an_unknown_or_tool_call_message_cannot_be_flagged(world):
    assert _flag(99).status_code == 404
    assert _flag(2).status_code == 422
    assert flags.list_flags(SID) == []


def test_flagging_an_unknown_session_is_404(world):
    resp = _client().post("/api/sessions/mock-nope/message-flags", json={"index": 0, "kind": "bookmark"})
    assert resp.status_code == 404


def test_the_request_cannot_carry_the_text(world):
    assert _flag(0, excerpt="forged").status_code == 422


def test_the_request_has_no_tag_because_a_message_flag_stores_none(world):
    assert _flag(0, tag="issue").status_code == 422


def test_a_github_issue_is_created_after_the_flag_and_its_link_kept(world):
    cli, target, _ = world
    resp = _issue_flag(target.id, title=" Parser fails ", body="Body", note="n")
    assert resp.status_code == 201
    body = resp.json()
    assert cli.calls == [(target.path, "Parser fails", "Body")] and body["github"] == {"url": URL}
    follow_up = body["follow_up"]
    assert (follow_up["kind"], follow_up["status"], follow_up["title"], _links(follow_up), follow_up["note"]) == (
        "fix-later", "waiting", "Parser fails", [URL], "n")
    assert body["flag"]["follow_up_id"] == follow_up["id"] and _links(body["flag"]) == [URL]
    assert "issue_url" not in resp.text
    assert follow_up["flags"][0]["message_index"] == 1


def test_the_flag_is_saved_before_the_cli_is_called(world, monkeypatch):
    _, target, _ = world
    seen = []

    class Watching:
        def create_issue(self, *args):
            seen.append((len(flags.list_flags(SID)), len(store.list_follow_ups())))
            return URL

    monkeypatch.setattr(issue_service, "cli", Watching())
    assert _issue_flag(target.id).status_code == 201
    assert seen == [(1, 1)]


def test_a_refused_github_issue_keeps_the_flag_without_a_link_and_can_be_retried(world):
    cli, target, _ = world
    cli.url = None
    resp = _issue_flag(target.id, note="kept")
    assert resp.status_code == 201
    body = resp.json()
    assert "GitHub CLI" in body["github"]["error"] and body["follow_up"]["issues"] == []
    assert body["flag"]["follow_up_id"] == body["follow_up"]["id"] and body["follow_up"]["note"] == "kept"
    url = f"/api/follow-ups/{body['follow_up']['id']}/github-issue"
    again = {"target_id": target.id, "title": "T"}
    refused = _client().post(url, json=again)
    assert refused.status_code == 409 and "GitHub CLI" in refused.json()["detail"]
    cli.url = URL
    linked = _client().post(url, json=again).json()
    assert linked["url"] == URL and _links(linked["follow_up"]) == [URL]
    second = cli.url = "https://github.com/alice/mock-app/issues/8"
    added = _client().post(url, json=again).json()
    assert added["url"] == second and _links(added["follow_up"]) == [URL, second]
    listed = _client().get(f"/api/sessions/{SID}/messages").json()["messages"]
    assert [_links(m["flag"]) for m in listed if m["flag"]] == [[URL, second]]
    assert len(store.list_follow_ups()) == 1


@pytest.mark.parametrize("target_id, title", [("nope", "T"), (None, " ")])
def test_an_unknown_target_or_a_blank_title_still_saves_the_flag_and_says_why(world, target_id, title):
    cli, target, _ = world
    resp = _issue_flag(target_id or target.id, title=title)
    assert resp.status_code == 201 and resp.json()["github"]["error"]
    assert cli.calls == [] and len(flags.list_flags(SID)) == 1


def test_a_flagged_message_is_refused_before_the_cli(world):
    cli, target, _ = world
    assert _flag(1).json()["github"] is None
    assert _issue_flag(target.id).status_code == 409
    assert cli.calls == [] and len(store.list_follow_ups()) == 1


def test_a_link_that_cannot_be_saved_keeps_the_flag_and_names_the_issue(world, monkeypatch):
    _, target, _ = world

    def locked(*args, **kwargs):
        raise sqlite3.OperationalError("locked")

    monkeypatch.setattr(linked_issue_store, "add", locked)
    resp = _issue_flag(target.id)
    assert resp.status_code == 201 and URL in resp.json()["github"]["error"]
    assert len(flags.list_flags(SID)) == 1 and len(store.list_follow_ups()) == 1


def test_a_note_of_twenty_thousand_characters_is_kept_and_one_more_is_refused(world):
    assert _flag(1, note="x" * 20_001).status_code == 422
    assert flags.list_flags(SID) == []
    assert _flag(1, note="x" * 20_000).json()["follow_up"]["note"] == "x" * 20_000


# --- resolving a stored flag ----------------------------------------------------------------------

def _stored(**over):
    base = dict(session_id=SID, entry_uuid="mock-a2", block_position=0, message_index=4, role="assistant",
                kind="text", message_at=None, excerpt="The loop never checks")
    follow_up = store.NewFollowUp("bookmark", "The loop")
    return flags.create_flag(flags.NewMessageFlag(**{**base, **over}), follow_up, "2024-01-01T10:00:00+00:00")[1]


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


# --- local only -----------------------------------------------------------------------------------

def test_every_flag_write_refuses_a_remote_device_and_stores_nothing(world):
    stored = _stored()
    remote = _remote_client()
    assert remote.post(f"/api/sessions/{SID}/message-flags", json={"index": 0, "kind": "bookmark"}).status_code == 403
    assert remote.post("/api/follow-ups/draft", json={"note": "x", "session_id": SID, "message_index": 0}).status_code == 403
    assert flags.list_flags(SID) == [stored]
    assert remote.get(f"/api/sessions/{SID}/messages").status_code == 200


# --- 2.5 draft over HTTP --------------------------------------------------------------------------

def test_the_draft_names_the_message_when_an_index_is_given(world):
    drafted = _client().post(
        "/api/follow-ups/draft", json={"note": "Loop is wrong.", "session_id": SID, "message_index": 0}
    ).json()
    assert 'User message' in drafted["prompt"] and "why does the parser fail" in drafted["issue_body"]


def test_the_draft_without_an_index_names_no_message_and_a_bad_index_is_refused(world):
    drafted = _client().post("/api/follow-ups/draft", json={"note": "Loop is wrong.", "session_id": SID}).json()
    assert "About the message" not in drafted["prompt"]
    body = {"note": "x", "session_id": SID, "message_index": 99}
    assert _client().post("/api/follow-ups/draft", json=body).status_code == 404
    assert _client().post("/api/follow-ups/draft", json={**body, "message_index": 2}).status_code == 404
    assert _client().post("/api/follow-ups/draft", json={"note": "x", "message_index": 0}).status_code == 422


# --- the flags a follow-up lists ------------------------------------------------------------------

def _listed(flag):
    return follow_up_service.get_follow_up(flag["follow_up_id"])


def test_a_follow_up_lists_the_message_it_came_from(world):
    flag = _flag(0, note="first").json()["flag"]
    item = _listed(flag)["flags"][0]
    assert item["type"] == "message" and item["flag_id"] == flag["id"] and item["session_id"] == SID
    assert (item["role"], item["kind"], item["message_at"]) == ("user", "text", STAMP)
    assert item["excerpt"].startswith("why does") and item["flagged_at"]
    assert item["session_deleted"] is False and item["session_title"]


def test_the_flag_of_a_deleted_session_keeps_its_text_and_is_marked_deleted(world):
    flag = _flag(0).json()["flag"]
    _transcript_path(world[2]).unlink()
    snapshot.refresh()
    listed = _listed(flag)
    assert listed["flags"][0]["session_deleted"] is True
    assert listed["flags"][0]["excerpt"].startswith("why does the parser")
    assert listed["flagged_in"]["deleted"] is True


def test_messages_page_reports_every_flag_of_the_session_not_only_the_page(world):
    _flag(0)
    _flag(4)
    body = _client().get(f"/api/sessions/{SID}/messages?offset=0&limit=2").json()
    assert body["has_more"] is True
    assert [m["index"] for m in body["messages"] if m["flag"]] == [0]
    assert body["flagged_total"] == 2


def test_a_message_flag_saves_the_linked_issues_in_its_flag_and_follow_up(world):
    links = ["https://github.com/alice/mock-app/issues/3", "https://gitlab.example.com/alice/mock-app/-/issues/4"]

    resp = _flag(issue_links=links)

    assert resp.status_code == 201
    assert _links(resp.json()["flag"]) == links and _links(resp.json()["follow_up"]) == links


@pytest.mark.parametrize("links", [
    ["https://github.com/alice/mock-app/pull/5"],
    ["https://github.com/alice/mock-app/issues/3", "https://github.com/alice/mock-app/issues/3"],
])
def test_a_message_flag_with_a_bad_or_doubled_link_saves_nothing(world, links):
    resp = _flag(issue_links=links)

    assert resp.status_code == 422 and resp.json()["detail"]
    assert _rows() == ([], [])
