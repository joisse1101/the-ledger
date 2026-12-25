"""Continue: the prompt of each kind of follow-up and the note file it writes, in a temp home. Nothing starts
`claude` or `gh`."""

import os
import shutil
from datetime import datetime, timezone

import pytest

from app import deps
from app.core.linked_issue import IssueRef
from app.domain.live_snapshot import LiveSnapshot
from app.repositories import linked_issue_store, session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import paths, snapshot
from app.services import (
    checkpoint_flag_service, continue_service, follow_up_service, handover_files, message_flag_service,
    note_service, session_log_service,
)
from app.services.errors import Conflict, NotFound
from test_api_data import TOKEN, _add_session, _client, _remote_client

SID = "mock-a"
STAMP = "2024-01-01T10:00:00Z"
ISSUES = ("https://github.com/alice/mock-app/issues/12", "https://github.com/alice/mock-app/issues/3")


def _clock(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone().strftime("%H:%M")


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch, tmp_path):
    write_config(isolated_db / "claude.json", {})
    folder = tmp_path / "work" / "alpha"
    folder.mkdir(parents=True)
    _add_session(isolated_db, write_transcript, SID, str(folder), text="build the parser", ts=STAMP)
    snapshot.refresh()
    live = []
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: list(live), live_context=lambda i, c: None, transcript_activity=lambda i, c: None,
        ttl=0,
    ))
    monkeypatch.setattr(deps, "access_token", TOKEN)
    memory = handover_files.memory_dir(str(folder))
    assert memory.resolve().is_relative_to(tmp_path.resolve())  # never the real home

    class World:
        pass

    World.folder, World.memory, World.live, World.root = folder, memory, live, isolated_db
    return World


def _flag(kind="fix-later", note="Fix the empty input case.", title=""):
    return follow_up_service.flag_session(SID, kind, note=note, title=title)["follow_up"]["id"]


def _continue(follow_up_id):
    return continue_service.prompt_for(follow_up_id)


def _files(world):
    return sorted(p.name for p in world.memory.iterdir()) if world.memory.is_dir() else []


def test_a_fix_later_names_the_note_and_the_file_it_saves(world):
    number = _flag(title="Empty input")

    answer = _continue(number)

    name = f"followup-empty-input-fu{number}.md"
    assert answer["prompt"] == f"Fix: Fix the empty input case.\nRead {name} first. (Ledger follow-up FU-{number})"
    assert (answer["reason"], answer["file"], answer["folder"], answer["folder_exists"]) == (
        "", name, str(world.folder), True)
    assert answer["same_session"] == {
        "session_id": SID, "title": "build the parser", "folder": str(world.folder), "state": "available"}
    body = (world.memory / name).read_text(encoding="utf-8")
    assert "Empty input" in body and "Fix the empty input case." in body
    assert 'Flagged on session "build the parser"' in body
    assert _files(world) == [name]


@pytest.mark.parametrize(
    "numbers, sentences",
    [((), ""), ((12,), " GitHub issue #12."), ((12, 3), " GitHub issue #12. GitHub issue #3.")],
)
def test_a_fix_later_names_each_linked_issue_in_the_prompt_and_the_file(world, numbers, sentences):
    number = _flag()
    for issue in numbers:
        ref = IssueRef("github", "github.com", "alice/mock-app", issue)
        linked_issue_store.add(number, ref, datetime.now(timezone.utc).isoformat())

    answer = _continue(number)

    assert answer["prompt"].splitlines()[0] == f"Fix: Fix the empty input case.{sentences}"
    body = (world.memory / answer["file"]).read_text(encoding="utf-8")
    assert [line for line in body.splitlines() if line.startswith("GitHub issue: ")] == [
        f"GitHub issue: {url}" for url in ISSUES[: len(numbers)]]


def test_a_gitlab_issue_is_named_as_gitlab_in_the_prompt_and_the_file(world):
    number = _flag()
    ref = IssueRef("gitlab", "gitlab.example.com", "bob/mock-api", 7)
    linked_issue_store.add(number, ref, datetime.now(timezone.utc).isoformat())

    answer = _continue(number)

    assert answer["prompt"].splitlines()[0] == "Fix: Fix the empty input case. GitLab issue #7."
    assert f"GitLab issue: {ref.url}" in (world.memory / answer["file"]).read_text(encoding="utf-8").splitlines()


def test_a_second_continue_rewrites_the_same_file_after_an_edit_and_leaves_the_index(world):
    world.memory.mkdir(parents=True)
    (world.memory / "MEMORY.md").write_text("- [Other](other.md) - keep me\n", encoding="utf-8")
    number = _flag(title="Empty input")
    first = _continue(number)["file"]
    store.update_follow_up(number, datetime.now(timezone.utc).isoformat(), title="Renamed", note="A new note")

    second = _continue(number)

    assert second["file"] == first and second["prompt"].startswith("Fix: A new note.")
    assert "A new note" in (world.memory / first).read_text(encoding="utf-8")
    assert _files(world) == ["MEMORY.md", first]
    assert (world.memory / "MEMORY.md").read_text(encoding="utf-8") == "- [Other](other.md) - keep me\n"


def test_flagging_alone_writes_no_file(world):
    _flag()

    assert _files(world) == []


def test_a_bookmarked_message_is_named_by_its_text_and_time(world):
    result = message_flag_service.flag_message(SID, 0, "bookmark", "for later")
    number = result["follow_up"]["id"]

    answer = _continue(number)

    assert answer["prompt"] == (
        'Look at the bookmarked message "build the parser"\n'
        f"from build the parser, {_clock(STAMP)}. Read {answer['file']} first. (Ledger follow-up FU-{number})"
    )
    body = (world.memory / answer["file"]).read_text(encoding="utf-8")
    assert "for later" in body and "### Message from session" in body and "build the parser" in body


def test_a_bookmarked_checkpoint_is_named_by_its_row(world):
    at = "2024-01-01T11:30:00+00:00"
    row = store.add_checkpoint(SID, at, "Lexer done.\nParser next.", "ledger", "ok", None, "")
    number = checkpoint_flag_service.flag_row(SID, row["id"], False, "bookmark")["follow_up"]["id"]

    answer = _continue(number)

    assert answer["prompt"].splitlines() == [
        'Look at the bookmarked checkpoint "Lexer done."',
        f"from build the parser, {_clock(at)}. Read {answer['file']} first. (Ledger follow-up FU-{number})",
    ]
    assert "Parser next." in (world.memory / answer["file"]).read_text(encoding="utf-8")


def test_a_bookmarked_session_and_a_note_are_looked_at_by_title(world):
    session = _flag("bookmark", note="", title="The parser")
    note = note_service.create_note("thought", "Try a table", SID)
    noted = note_service.flag_note(note["id"], "bookmark")["follow_up"]["id"]

    for number, title in ((session, "The parser"), (noted, "Try a table")):
        answer = _continue(number)
        assert answer["prompt"] == f"Look at {title}\nRead {answer['file']} first. (Ledger follow-up FU-{number})"
    assert "Try a table" in (world.memory / answer["file"]).read_text(encoding="utf-8")


def test_a_note_without_a_session_has_no_folder_so_the_prompt_holds_the_note(world):
    note = note_service.create_note("thought", "Try a table")
    number = note_service.flag_note(note["id"], "fix-later")["follow_up"]["id"]

    answer = _continue(number)

    assert (answer["file"], answer["folder"], answer["folder_exists"], answer["same_session"]) == ("", "", False, None)
    assert answer["prompt"].startswith("Fix: Try a table.\nNote: Try a table")
    assert answer["prompt"].endswith(f"(Ledger follow-up FU-{number})")


def test_a_handover_names_its_file_and_writes_no_note_file(world):
    handover = session_log_service.save_handover(SID, "## Goal\nx", "handover-x-mock-a.md", message_count=1)
    number = follow_up_service.create_for_handover(SID, handover)["id"]

    answer = _continue(number)

    assert answer["prompt"] == (
        f"Continue the work in handover-x-mock-a.md.\nRead that note first. (Ledger follow-up FU-{number})")
    assert answer["file"] == "handover-x-mock-a.md" and _files(world) == []


def test_a_handover_without_a_saved_file_says_so(world):
    handover = session_log_service.save_handover(SID, "## Goal\nx", "", message_count=1)
    number = follow_up_service.create_for_handover(SID, handover)["id"]

    answer = _continue(number)

    assert (answer["prompt"], answer["reason"], answer["file"]) == (None, "No handover file was saved", "")


def test_a_deleted_session_keeps_its_handover_file_reachable_by_full_path(world):
    handover = session_log_service.save_handover(SID, "## Goal\nx", "handover-x-mock-a.md", message_count=1)
    number = follow_up_service.create_for_handover(SID, handover)["id"]
    world.memory.mkdir(parents=True)
    (world.memory / "handover-x-mock-a.md").write_text("x", encoding="utf-8")
    next((world.root / "projects").rglob(f"{SID}.jsonl")).unlink()
    snapshot.refresh()
    store.purge_session(SID)

    answer = _continue(number)

    assert str(world.memory / "handover-x-mock-a.md") in answer["prompt"]
    assert (answer["same_session"]["state"], answer["folder"]) == ("deleted", "")
    (world.memory / "handover-x-mock-a.md").unlink()
    gone = _continue(number)
    assert (gone["prompt"], gone["reason"]) == (None, "The handover file can no longer be found")


def test_a_folder_that_is_gone_is_named_by_the_full_path_and_cannot_be_resumed(world):
    number = _flag()
    shutil.rmtree(world.folder)

    answer = _continue(number)

    path = world.memory / answer["file"].split(os.sep)[-1]
    assert answer["file"] == str(path) and path.is_file()
    assert f"Read {path} first." in answer["prompt"]
    assert (answer["folder_exists"], answer["same_session"]["state"]) == (False, "folder-gone")


def test_a_session_whose_process_runs_is_open(world):
    number = _flag()
    world.live.append(ClaudeSession(
        pid=7, session_id=SID, cwd=str(world.folder), name="n", status="idle", kind="interactive", entrypoint="cli",
        version="2", started_at=None, updated_at=datetime.now(timezone.utc), status_updated_at=None, raw={},
        project="alpha",
    ))

    assert _continue(number)["same_session"]["state"] == "open"


def test_a_memory_folder_that_cannot_be_written_puts_the_note_and_the_text_in_the_prompt(world):
    number = message_flag_service.flag_message(SID, 0, "fix-later", "the note")["follow_up"]["id"]
    world.memory.parent.mkdir(parents=True, exist_ok=True)
    world.memory.write_text("a file where the folder should be", encoding="utf-8")

    answer = _continue(number)

    assert answer["file"] == ""
    assert answer["prompt"] == (
        f'Fix: the note.\nNote: the note. Flagged text: "build the parser". (Ledger follow-up FU-{number})')


@pytest.mark.parametrize("note, quoted", [("is it done?", "is it done?"), ("stop!", "stop!"), ("done.", "done."), ("open", "open.")])
def test_an_inline_note_ends_with_one_end_mark(world, note, quoted):
    number = message_flag_service.flag_message(SID, 0, "fix-later", note)["follow_up"]["id"]
    world.memory.parent.mkdir(parents=True, exist_ok=True)
    world.memory.write_text("a file where the folder should be", encoding="utf-8")

    assert f'\nNote: {quoted} Flagged text: ' in _continue(number)["prompt"]


def test_a_cut_short_write_leaves_no_half_file(world, monkeypatch):
    number = _flag()

    def fail(*args):
        raise OSError("disk full")

    monkeypatch.setattr(handover_files.os, "replace", fail)

    assert _continue(number)["file"] == "" and _files(world) == []


def test_long_quotes_are_cut_so_the_number_stays_in_the_prompt_and_the_file_keeps_them_whole(world):
    note = "word " * 4_000
    number = _flag(note=note, title="t" * 300)

    answer = _continue(number)

    assert len(answer["prompt"]) <= handover_files.PROMPT_CHARS
    assert answer["prompt"].endswith(f"(Ledger follow-up FU-{number})")
    assert note.strip() in (world.memory / answer["file"]).read_text(encoding="utf-8")


def test_a_done_follow_up_is_a_conflict_and_an_unknown_one_is_not_found(world):
    number = _flag()
    follow_up_service.mark_done(number)

    with pytest.raises(Conflict):
        _continue(number)
    with pytest.raises(NotFound):
        _continue(999)
    assert _files(world) == []


def test_the_route_answers_this_pc_and_refuses_another_device_without_writing(world):
    number = _flag()
    url = f"/api/follow-ups/{number}/prompt"

    assert _remote_client().post(url).status_code == 403 and _files(world) == []
    response = _client().post(url)
    assert response.status_code == 200 and response.json()["file"] == _files(world)[0]
    assert _client().post("/api/follow-ups/999/prompt").status_code == 404
