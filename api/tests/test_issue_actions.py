"""Drafting and writing a GitHub issue, over HTTP with a fake `gh`."""

import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.core.linked_issue import IssueRef
from app.domain.repo_targets import RepoTarget
from app.repositories import checkpoint_flag_store, note_store, session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import snapshot
from app.services import follow_up_service, issue_service, repo_target_service
from log_events import events
from test_api_data import TOKEN, _add_session, _client, _remote_client

SID = "mock-a"
URL = "https://github.com/alice/mock-app/issues/12"
SECOND = "https://github.com/alice/mock-app/issues/13"
GITHUB_LINK = "https://github.com/alice/mock-app/issues/3"
GITLAB_LINK = "https://gitlab.example.com/alice/mock-app/-/issues/4"
PULL_LINK = "https://github.com/alice/mock-app/pull/5"


class FakeGh:
    def __init__(self):
        self.calls = []
        self.url = URL

    def create_issue(self, folder, title, body):
        self.calls.append((folder, title, body))
        return self.url


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch, tmp_path):
    write_config(isolated_db / "claude.json", {})
    folder = tmp_path / "work" / "alpha"
    folder.mkdir(parents=True)
    _add_session(isolated_db, write_transcript, SID, str(folder), text="build the parser",
                 ts=(datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))
    snapshot.refresh()
    session = ClaudeSession(
        pid=7, session_id=SID, cwd=str(folder), name="n", status="idle", kind="interactive", entrypoint="cli",
        version="2", started_at=None, updated_at=datetime.now(timezone.utc), status_updated_at=None, raw={},
        project="alpha",
    )
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [session], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    target = RepoTarget("t" * 16, str(folder), "alpha", "project", str(folder))
    monkeypatch.setattr(repo_target_service, "list_targets", lambda: [target])
    gh = FakeGh()
    monkeypatch.setattr(issue_service, "cli", gh)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return gh, folder, target


def _flag(note="Focus ring is missing."):
    return follow_up_service.flag_session(SID, "fix-later", note=note, title="Focus ring")["follow_up"]


def _links(follow_up):
    return [issue["url"] for issue in follow_up["issues"]]


def _stored_links(follow_up_id):
    return _links(follow_up_service.get_follow_up(follow_up_id))


def test_draft_is_made_from_the_note_and_the_session(world):
    resp = _client().post("/api/follow-ups/draft", json={"note": "Focus ring is missing. Bad.", "session_id": SID})
    drafted = resp.json()
    assert resp.status_code == 200 and drafted["title"] == "Focus ring is missing"
    assert "(alpha" in drafted["prompt"] and "Focus ring is missing. Bad." in drafted["prompt"]
    assert "## Found in" in drafted["issue_body"]


def test_draft_refuses_an_empty_note_and_an_unknown_session(world):
    assert _client().post("/api/follow-ups/draft", json={"note": " "}).status_code == 422
    assert _client().post("/api/follow-ups/draft", json={"note": "x", "session_id": "mock-nope"}).status_code == 404


def test_write_creates_the_issue_in_the_target_folder_and_keeps_its_link(world):
    gh, folder, target = world
    follow_up = _flag()

    resp = _client().post(f"/api/follow-ups/{follow_up['id']}/github-issue",
                          json={"target_id": target.id, "title": " Title ", "body": "Body"})

    assert resp.status_code == 200
    follow_up = resp.json()["follow_up"]
    assert resp.json()["url"] == URL and _links(follow_up) == [URL]
    assert (follow_up["status"], follow_up["project"]) == ("waiting", "alpha")
    assert gh.calls == [(str(folder), "Title", "Body")]


def test_a_second_issue_joins_the_list_and_the_answer_names_the_new_one(world):
    gh, _, target = world
    follow_up = _flag()
    url = f"/api/follow-ups/{follow_up['id']}/github-issue"
    body = {"target_id": target.id, "title": "T"}
    assert _client().post(url, json=body).status_code == 200
    gh.url = SECOND

    resp = _client().post(url, json=body)

    assert resp.status_code == 200 and resp.json()["url"] == SECOND
    assert _links(resp.json()["follow_up"]) == [URL, SECOND] and len(gh.calls) == 2


def test_an_unreadable_link_is_named_in_the_refusal_and_not_kept(world, logged):
    gh, _, target = world
    gh.url = "https://github.com/alice/mock-app/pull/12"
    follow_up = _flag()

    resp = _client().post(f"/api/follow-ups/{follow_up['id']}/github-issue", json={"target_id": target.id, "title": "T"})

    assert resp.status_code == 409 and gh.url in resp.json()["detail"]
    assert _stored_links(follow_up["id"]) == []
    lost = [attributes for name, _, attributes in events(logged) if name == "follow_up.issue_link_lost"]
    assert len(lost) == 1 and gh.url not in str(logged)


def test_a_failed_gh_is_a_conflict_and_keeps_no_link(world):
    gh, _, target = world
    follow_up = _flag()
    url = f"/api/follow-ups/{follow_up['id']}/github-issue"
    body = {"target_id": target.id, "title": "T"}
    assert _client().post(url, json=body).status_code == 200
    gh.url = None
    resp = _client().post(url, json=body)
    assert resp.status_code == 409 and "GitHub CLI" in resp.json()["detail"]
    assert _stored_links(follow_up["id"]) == [URL]


def test_write_refuses_an_unknown_target_a_path_and_a_blank_title(world):
    follow_up = _flag()
    url = f"/api/follow-ups/{follow_up['id']}/github-issue"
    assert _client().post(url, json={"target_id": "nope", "title": "T"}).status_code == 404
    assert _client().post(url, json={"target_id": "x", "title": "T", "path": "C:/x"}).status_code == 422
    assert _client().post(url, json={"target_id": world[2].id, "title": " "}).status_code == 422
    assert _client().post("/api/follow-ups/99/github-issue", json={"target_id": world[2].id, "title": "T"}).status_code == 404


def test_the_new_routes_refuse_a_remote_device_even_with_a_token(world):
    remote = _remote_client()
    assert remote.post("/api/follow-ups/draft", json={"note": "x"}).status_code == 403
    assert remote.post("/api/follow-ups/1/github-issue", json={"target_id": "x", "title": "x"}).status_code == 403
    no_csrf = _remote_client(csrf=False)
    assert no_csrf.post("/api/follow-ups/1/github-issue", json={"target_id": "x", "title": "x"}).status_code == 403


def test_the_start_session_route_is_gone(world):
    follow_up = _flag()

    resp = _client().post(f"/api/follow-ups/{follow_up['id']}/start-session", json={"target_id": world[2].id, "prompt": "x"})

    assert resp.status_code in (404, 405)


# --- an issue asked for with a flag ------------------------------------------------------------------

def _flag_with_issue(path, target_id, kind="fix-later", **extra):
    body = {"kind": kind, "github_issue": {"target_id": target_id, "title": "Focus ring", "body": "B"}, **extra}
    return _client().post(path, json=body)


_SOURCES = [
    ("/api/follow-ups", {"session_id": SID}),
    (f"/api/sessions/{SID}/message-flags", {"index": 0}),
    (f"/api/sessions/{SID}/checkpoint-flags", {"started": True}),
]


@pytest.mark.parametrize("path, extra", _SOURCES)
def test_each_source_saves_the_follow_up_and_answers_the_created_issue(world, path, extra):
    gh, folder, target = world

    resp = _flag_with_issue(path, target.id, **extra)

    assert resp.status_code == 201 and resp.json()["github"] == {"url": URL}
    assert _links(resp.json()["follow_up"]) == [URL] and resp.json()["follow_up"]["title"] == "Focus ring"
    assert gh.calls == [(str(folder), "Focus ring", "B")]


@pytest.mark.parametrize("path, extra", _SOURCES)
def test_each_source_keeps_the_follow_up_when_github_refuses_and_a_retry_links_it(world, path, extra):
    gh, _, target = world
    gh.url = None

    resp = _flag_with_issue(path, target.id, **extra)

    follow_up = resp.json()["follow_up"]
    assert resp.status_code == 201 and "GitHub CLI" in resp.json()["github"]["error"]
    assert follow_up["issues"] == [] and len(store.list_follow_ups()) == 1
    gh.url = URL
    url = f"/api/follow-ups/{follow_up['id']}/github-issue"
    assert _links(_client().post(url, json={"target_id": target.id, "title": "T"}).json()["follow_up"]) == [URL]
    assert len(gh.calls) == 2


@pytest.mark.parametrize("path, extra", _SOURCES)
def test_each_source_refuses_a_bookmark_with_an_issue_before_saving(world, path, extra):
    gh, _, target = world

    resp = _flag_with_issue(path, target.id, kind="bookmark", **extra)

    assert resp.status_code == 422 and gh.calls == [] and store.list_follow_ups() == []


def test_two_flags_on_one_session_make_two_follow_ups(world):
    client = _client()
    for kind in ("fix-later", "bookmark"):
        assert client.post("/api/follow-ups", json={"session_id": SID, "kind": kind}).status_code == 201
    assert [f["kind"] for f in store.list_follow_ups(session_id=SID)] == ["bookmark", "fix-later"]


def test_a_session_takes_a_long_note(world):
    resp = _client().post("/api/follow-ups", json={"session_id": SID, "kind": "bookmark", "note": "x" * 20_000})
    assert resp.status_code == 201 and resp.json()["follow_up"]["note"] == "x" * 20_000
    assert resp.json()["github"] is None


# --- existing issues linked with a flag ---------------------------------------------------------------

@pytest.mark.parametrize("path, extra", _SOURCES)
def test_each_source_saves_the_linked_issues_of_both_hosts_with_a_bookmark(world, path, extra):
    resp = _client().post(path, json={"kind": "bookmark", "issue_links": [GITHUB_LINK, GITLAB_LINK], **extra})

    assert resp.status_code == 201
    assert _links(resp.json()["follow_up"]) == [GITHUB_LINK, GITLAB_LINK]


@pytest.mark.parametrize("path, extra", _SOURCES)
@pytest.mark.parametrize("links, reason", [
    ([GITHUB_LINK, PULL_LINK], "An issue link is not valid."),
    (["#3"], "An issue link is not valid."),
    ([f"{GITHUB_LINK} {GITLAB_LINK}"], "An issue link is not valid."),
    ([GITHUB_LINK, GITLAB_LINK, "http://GitHub.com/Alice/Mock-App/issues/3/"],
     "GitHub Alice/Mock-App #3 is already added."),
])
def test_each_source_refuses_a_bad_or_doubled_link_and_saves_nothing(world, path, extra, links, reason):
    gh, _, target = world

    resp = _flag_with_issue(path, target.id, issue_links=links, **extra)

    assert resp.status_code == 422 and resp.json()["detail"] == reason
    assert gh.calls == [] and store.list_follow_ups() == []
    assert checkpoint_flag_store.list_flags(SID) == []


@pytest.mark.parametrize("path, extra", _SOURCES)
def test_each_source_puts_the_created_issue_after_the_linked_one(world, path, extra):
    _, _, target = world

    resp = _flag_with_issue(path, target.id, issue_links=[GITLAB_LINK], **extra)

    assert resp.status_code == 201 and resp.json()["github"] == {"url": URL}
    assert _links(resp.json()["follow_up"]) == [GITLAB_LINK, URL]


@pytest.mark.parametrize("path, extra", _SOURCES)
def test_each_source_keeps_the_linked_issue_when_github_refuses_the_new_one(world, path, extra):
    gh, _, target = world
    gh.url = None

    resp = _flag_with_issue(path, target.id, issue_links=[GITLAB_LINK], **extra)

    assert resp.status_code == 201 and "GitHub CLI" in resp.json()["github"]["error"]
    assert _links(resp.json()["follow_up"]) == [GITLAB_LINK]


def test_a_flag_takes_at_most_fifty_links(world):
    links = [f"https://github.com/alice/mock-app/issues/{n}" for n in range(1, 52)]

    resp = _client().post("/api/follow-ups", json={"session_id": SID, "kind": "bookmark", "issue_links": links})

    assert resp.status_code == 422 and store.list_follow_ups() == []


def test_a_follow_up_whose_issues_cannot_be_written_is_not_saved(world):
    ref = IssueRef("github", "github.com", "alice/mock-app", 3)
    new = store.NewFollowUp("bookmark", "x", issues=(ref, ref))

    with pytest.raises(sqlite3.IntegrityError):
        store.create_follow_up(new, store.NewEvent("flagged", "you", SID), "2024-01-01T10:00:00+00:00")

    assert store.list_follow_ups() == []


# --- flagging a note ---------------------------------------------------------------------------------

def _note(text="Retry the upload\nIt drops at 90 percent", session_id=SID):
    body = {"text": text, **({"session_id": session_id} if session_id else {})}
    return _client().post("/api/notes", json=body).json()["note"]


def test_a_flagged_note_gets_a_waiting_follow_up_with_its_text_and_stays_as_it_was(world):
    note = _note()
    assert note["flag_follow_up"] is None

    resp = _client().post(f"/api/notes/{note['id']}/flag", json={"kind": "fix-later"})

    assert resp.status_code == 201
    follow_up = resp.json()["follow_up"]
    assert (follow_up["kind"], follow_up["status"], follow_up["title"], follow_up["note"], follow_up["project"]) == (
        "fix-later", "waiting", "Retry the upload", note["text"], "alpha")
    row = _client().get("/api/notes").json()["notes"][0]
    assert row["text"] == note["text"] and row["updated_at"] == note["updated_at"]
    assert row["flag_follow_up"] == {
        "id": follow_up["id"], "kind": "fix-later", "status": "waiting", "title": "Retry the upload"}
    assert follow_up["notes"][0]["flag_follow_up"]["id"] == follow_up["id"]


def test_a_typed_note_titles_the_follow_up_of_a_note_without_a_session(world):
    note = _note(session_id=None)

    follow_up = _client().post(
        f"/api/notes/{note['id']}/flag", json={"kind": "bookmark", "note": " Look again\nlater "}
    ).json()["follow_up"]

    assert (follow_up["title"], follow_up["note"], follow_up["flagged_in"]) == ("Look again", "Look again\nlater", None)


def test_a_note_is_flagged_once_and_never_as_a_handover(world):
    note = _note()
    url = f"/api/notes/{note['id']}/flag"
    assert _client().post(url, json={"kind": "handover"}).status_code == 422
    assert store.list_follow_ups() == []
    assert _client().post(url, json={"kind": "bookmark"}).status_code == 201
    assert _client().post(url, json={"kind": "fix-later"}).status_code == 409
    assert len(store.list_follow_ups()) == 1
    assert _client().post("/api/notes/999/flag", json={"kind": "bookmark"}).status_code == 404
    assert _remote_client().post(url, json={"kind": "bookmark"}).status_code == 403


def test_a_note_flagged_between_the_check_and_the_write_is_a_conflict_with_no_second_follow_up(world):
    note = _note()
    new = store.NewFollowUp("bookmark", "x")
    note_store.flag_note(note["id"], new, "2024-01-01T10:00:00+00:00")
    with pytest.raises(sqlite3.IntegrityError):
        note_store.flag_note(note["id"], new, "2024-01-01T10:00:00+00:00")
    assert len(store.list_follow_ups()) == 1


# --- drafting from a point ---------------------------------------------------------------------------

def _draft(**body):
    return _client().post("/api/follow-ups/draft", json={"note": "", **body})


def test_an_empty_note_is_drafted_from_the_session_title_or_the_flagged_text(world):
    checkpoint = store.add_checkpoint(SID, "2024-01-01T10:00:00+00:00", "Cache the tokens.", "ledger", "ok", None, "")

    assert _draft(session_id=SID).json()["title"] == "build the parser"
    assert _draft(session_id=SID, message_index=0).json()["title"] == "build the parser"
    assert _draft(session_id=SID, started=True).json()["title"] == "build the parser"
    assert _draft(session_id=SID, checkpoint_id=checkpoint["id"]).json()["title"] == "Cache the tokens"


def test_draft_refuses_an_unknown_point_two_points_and_a_point_without_a_session(world):
    assert _draft(session_id=SID, checkpoint_id=999).status_code == 404
    assert _draft(session_id=SID, checkpoint_id=1, started=True).status_code == 422
    assert _draft(note="x", started=True).status_code == 422
    assert checkpoint_flag_store.list_flags(SID) == []
