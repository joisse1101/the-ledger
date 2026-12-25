"""The handover writer with a fake model and a throwaway project-memory folder: no test starts `claude`
and none touches the real ~/.claude."""

import math
import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.core.linked_issue import IssueRef
from app.domain.live_snapshot import LiveSnapshot
from app.infra.claude_cli import ClaudeRunFailed
from app.repositories import checkpoint_flag_store, linked_issue_store, message_flag_store, session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import paths, snapshot
from app.services import follow_up_service, handover_point, handover_service, message_flag_service
from app.services.errors import Conflict, EstimateFailed, NotFound
from test_api_data import _add_session

CWD = "/h/alpha"
ANSWER = "## Goal\nShip it\n\n## Done\nNone\n\n## Open decisions\nNone\n\n## Next step\nRun tests\n\n## Files touched\nNone"


class FakeCli:
    def __init__(self, answers=None, error=None):
        self.answers, self.error, self.calls = list(answers or []), error, []

    def ask(self, prompt, model="haiku"):
        self.calls.append((prompt, model))
        if self.error:
            raise self.error
        return self.answers.pop(0) if self.answers else ANSWER


def _session(session_id, status="idle", minutes_ago=30):
    return ClaudeSession(
        pid=7, session_id=session_id, cwd=CWD, name="n", status=status, kind="interactive", entrypoint="cli",
        version="2", started_at=None, updated_at=datetime.now(timezone.utc) - timedelta(minutes=minutes_ago),
        status_updated_at=None, raw={}, project="alpha",
    )


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    fake = FakeCli()
    monkeypatch.setattr(handover_service, "cli", fake)
    live = []

    def use(*sessions):
        live[:] = sessions
        monkeypatch.setattr(deps, "live", LiveSnapshot(
            load_sessions=lambda: list(live), live_context=lambda i, c: None, transcript_activity=lambda i, c: None,
            ttl=0,
        ))

    def add(session_id, text="build the parser"):
        _add_session(isolated_db, write_transcript, session_id, CWD, text=text)
        snapshot.refresh()

    memory = isolated_db / "projects" / paths.sanitize_project_path(CWD) / "memory"
    return fake, use, add, memory


def test_a_handover_is_saved_in_the_table_and_in_memory(world):
    fake, use, add, memory = world
    add("mock-a")
    use(_session("mock-a", minutes_ago=30))

    written = handover_service.run("mock-a")

    assert written["handover"]["session_id"] == "mock-a"
    assert fake.calls[0][1] == "sonnet" and "build the parser" in fake.calls[0][0]
    saved = store.latest_handover("mock-a")
    assert saved["text"] == ANSWER and saved["pointer"].startswith("handover-") and saved["pointer"].endswith(".md")
    assert (memory / saved["pointer"]).read_text(encoding="utf-8").endswith(ANSWER + "\n")
    assert saved["pointer"] in (memory / "MEMORY.md").read_text(encoding="utf-8")


def test_the_memory_index_keeps_other_lines_and_does_not_repeat_a_handover(world):
    _, use, add, memory = world
    add("mock-a")
    memory.mkdir(parents=True)
    (memory / "MEMORY.md").write_text("- [Other](other.md) - keep me", encoding="utf-8")
    use(_session("mock-a"))
    handover_service.run("mock-a")
    store_pointer = store.latest_handover("mock-a")["pointer"]
    handover_service.run("mock-a")  # same file name: the index line is not added twice
    index = (memory / "MEMORY.md").read_text(encoding="utf-8")
    assert index.startswith("- [Other](other.md) - keep me\n") and index.count(f"({store_pointer})") == 1


def test_run_writes_now_clears_the_failure_and_ignores_the_wait(world):
    fake, use, add, _ = world
    add("mock-a")
    use(_session("mock-a", minutes_ago=2))
    store.record_handover_failure("mock-a", datetime.now(timezone.utc).isoformat(), "old")

    saved = handover_service.run("mock-a")

    assert saved["handover"]["text"] == ANSWER and store.handover_failures(["mock-a"]) == {}


def test_a_failed_run_says_why(world):
    fake, use, add, _ = world
    fake.error = ClaudeRunFailed("Claude did not answer in time. Retry later.")
    add("mock-a")
    use(_session("mock-a"))
    with pytest.raises(Conflict, match="did not answer"):
        handover_service.run("mock-a")


def test_run_is_refused_while_a_turn_runs_or_a_question_waits(world):
    fake, use, add, _ = world
    add("mock-a"), add("mock-b")
    use(_session("mock-a", status="busy"), _session("mock-b", status="waiting"))
    with pytest.raises(Conflict, match="A turn is running"):
        handover_service.run("mock-a")
    with pytest.raises(Conflict, match="Answer the question first"):
        handover_service.run("mock-b")
    with pytest.raises(NotFound):
        handover_service.run("mock-nope")
    assert fake.calls == []


def test_an_ended_session_gets_a_handover_with_the_folder_from_its_transcript(world):
    fake, use, add, memory = world
    add("mock-a")
    use()  # not live: Ended

    saved = handover_service.run("mock-a")

    assert saved["handover"]["text"] == ANSWER
    assert (memory / saved["handover"]["pointer"]).is_file()


def test_a_handed_over_session_gets_a_new_latest_handover(world):
    fake, use, add, _ = world
    add("mock-a")
    use()
    fake.answers = ["## Goal\nfirst", "## Goal\nsecond"]
    handover_service.run("mock-a")
    handover_service.run("mock-a")  # Handed over now: "Write handover again"
    assert store.latest_handover("mock-a")["text"] == "## Goal\nsecond"


def test_plan_matches_the_prompt_the_run_sends_and_calls_no_claude(world):
    fake, use, add, _ = world
    add("mock-a")
    use()

    estimate = handover_service.plan("mock-a")
    assert fake.calls == []
    handover_service.run("mock-a")

    prompt, model = fake.calls[0]
    assert estimate == {
        "model": "sonnet", "input_tokens": math.ceil(len(prompt) / 4), "reply_cap_tokens": 2000,
        "nothing_new": False,
    }
    assert model == "sonnet" and "2,000 tokens" in prompt


def test_plan_caps_the_input_at_about_15000_tokens(world, isolated_db, write_transcript):
    _, use, _, _ = world
    lines = [
        {"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": CWD, "sessionId": "mock-big",
         "message": {"content": f"{n:03d} " + "z" * 1990}}
        for n in range(60)  # 120,000 characters of text
    ]
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path(CWD) / "mock-big.jsonl", lines)
    snapshot.refresh()
    use()

    tokens = handover_service.plan("mock-big")["input_tokens"]

    # 60,000 characters of text (15,000 tokens) plus the fixed instructions and title.
    assert 15_000 <= tokens <= 15_000 + 200


def test_plan_of_an_unknown_session_is_not_found_and_an_unreadable_file_is_an_estimate_failure(world, monkeypatch):
    _, use, add, _ = world
    add("mock-a")
    use()
    with pytest.raises(NotFound):
        handover_service.plan("mock-nope")
    monkeypatch.setattr(
        "app.services.checkpoint_service.new_text",
        lambda path, cursor, strict=False: (_ for _ in ()).throw(OSError("gone")),
    )
    with pytest.raises(EstimateFailed):
        handover_service.plan("mock-a")


def test_an_unwritable_memory_folder_still_saves_the_handover(world, monkeypatch):
    _, use, add, memory = world
    add("mock-a")
    use(_session("mock-a"))
    memory.write_text("a file where the folder should be", encoding="utf-8")

    handover_service.run("mock-a")

    assert store.latest_handover("mock-a")["pointer"] == ""


def test_a_handover_creates_its_follow_up_and_the_run_result_carries_it(world):
    fake, use, add, _ = world
    add("mock-a")
    use()

    result = handover_service.run("mock-a")

    follow_up = result["follow_up"]
    assert (follow_up["status"], follow_up["title"]) == ("waiting", "build the parser")
    saved = store.latest_handover("mock-a")
    assert saved["follow_up_id"] == follow_up["id"] and saved["message_count"] == 1
    assert len(fake.calls) == 1  # the follow-up made no Claude call


def test_each_handover_gets_its_own_file(world):
    _, use, add, memory = world
    add("mock-a")
    use()

    first = handover_service.run("mock-a")["handover"]["pointer"]
    second = handover_service.run("mock-a")["handover"]["pointer"]
    third = handover_service.run("mock-a")["handover"]["pointer"]

    assert second == first.replace(".md", "-2.md") and third == first.replace(".md", "-3.md")
    assert all((memory / name).is_file() for name in (first, second, third))
    index = (memory / "MEMORY.md").read_text(encoding="utf-8")
    assert all(f"({name})" in index for name in (first, second, third))


def test_a_failed_follow_up_keeps_the_handover_and_says_why(world, monkeypatch):
    from app.services import session_log_service
    _, use, add, _ = world
    add("mock-a")
    use()

    def locked(*args, **kwargs):
        raise sqlite3.OperationalError("locked")

    monkeypatch.setattr(store, "create_handover_follow_up", locked)

    result = handover_service.run("mock-a")

    assert result["follow_up"] == {"error": "The follow-up could not be created."}
    assert store.latest_handover("mock-a")["text"] == ANSWER
    view = session_log_service.get_handover("mock-a")
    assert view["follow_up"] is None and view["follow_up_error"] == "The follow-up could not be created."
    assert session_log_service.status_of("mock-a") == "handed-over"  # a missing follow-up counts as Waiting


def test_the_resume_prompt_names_the_file_by_full_path_when_the_folder_is_gone(world):
    from app.services import session_log_service
    _, use, add, memory = world
    add("mock-a")
    use()
    handover_service.run("mock-a")

    view = session_log_service.get_handover("mock-a")

    number = view["follow_up"]["id"]
    assert view["resume_prompt"].splitlines() == [
        f"Continue the work in {memory / view['pointer']}.",
        f"Read that note first. (Ledger follow-up FU-{number})",
    ]


def test_the_resume_prompt_names_the_file_alone_when_the_folder_exists(isolated_db, tmp_path):
    from app.services import handover_files
    folder = tmp_path / "work"
    folder.mkdir()

    text, reason = handover_files.resume_prompt(str(folder), {"pointer": "h.md", "follow_up_id": 14}, str(folder))

    assert text == "Continue the work in h.md.\nRead that note first. (Ledger follow-up FU-14)" and reason == ""


def test_linked_issues_leave_the_session_cards_resume_prompt_as_it_is(world):
    from app.services import session_log_service
    _, use, add, _ = world
    add("mock-a")
    use()
    handover_service.run("mock-a")
    view = session_log_service.get_handover("mock-a")
    ref = IssueRef("github", "github.com", "alice/ui-library", 12)
    linked_issue_store.add(view["follow_up"]["id"], ref, datetime.now(timezone.utc).isoformat())

    assert session_log_service.get_handover("mock-a")["resume_prompt"] == view["resume_prompt"]
    assert "Linked issues" not in view["resume_prompt"]


def test_no_resume_prompt_without_a_saved_file_or_once_the_follow_up_is_done(world):
    from app.services import follow_up_service, session_log_service
    _, use, add, memory = world
    add("mock-a")
    use()
    memory.write_text("a file where the folder should be", encoding="utf-8")
    handover_service.run("mock-a")
    view = session_log_service.get_handover("mock-a")
    assert view["resume_prompt"] is None and view["resume_prompt_reason"] == "No handover file was saved"

    memory.unlink()
    handover_service.run("mock-a")
    follow_up_id = session_log_service.get_handover("mock-a")["follow_up"]["id"]
    assert session_log_service.get_handover("mock-a")["resume_prompt"]
    follow_up_service.mark_done(follow_up_id)
    assert session_log_service.get_handover("mock-a")["resume_prompt"] is None


def test_the_session_card_summary_says_where_the_work_went(world):
    from app.services import follow_up_service, session_log_service
    _, use, add, _ = world
    add("mock-a"), add("mock-b")
    use()
    follow_up_id = handover_service.run("mock-a")["follow_up"]["id"]
    assert session_log_service.handover_summary("mock-a")["status"] == "handed-over"

    follow_up_service.link(follow_up_id, "mock-b")

    summary = session_log_service.handover_summary("mock-a")
    assert summary["status"] == "ended"
    assert summary["follow_up"]["continued_in"] == {
        "id": follow_up_id, "session_id": "mock-b", "title": summary["follow_up"]["continued_in"]["title"],
        "deleted": False,
    }
    assert summary["follow_up"]["waiting"] is None and summary["follow_up"]["continues"] is None
    card = {c["session_id"]: c for c in session_log_service.get_timeline(months=["2024-01"])["cards"]}["mock-b"]
    assert card["follow_up"]["continues"]["session_id"] == "mock-a"


def test_a_run_counts_messages_the_snapshot_has_not_scanned_yet(world, isolated_db):
    _, use, add, _ = world
    add("mock-a")
    use(_session("mock-a"))
    path = isolated_db / "projects" / paths.sanitize_project_path(CWD) / "mock-a.jsonl"
    with path.open("a", encoding="utf-8") as f:
        f.write('{"type": "user", "sessionId": "mock-a", "message": {"content": "more"}}\n')

    handover_service.run("mock-a")

    assert store.latest_handover("mock-a")["message_count"] == 2


# --- a note and a point --------------------------------------------------------------------------------

def _talk(isolated_db, write_transcript, session_id="mock-a"):
    lines = [
        {"type": "user", "uuid": "mock-u1", "timestamp": "2024-01-01T10:00:00Z", "cwd": CWD,
         "sessionId": session_id, "message": {"content": "build the parser"}},
        {"type": "assistant", "uuid": "mock-a1", "timestamp": "2024-01-01T10:01:00Z", "cwd": CWD,
         "sessionId": session_id, "message": {"content": [{"type": "text", "text": "the lexer is half done"}]}},
    ]
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path(CWD) / f"{session_id}.jsonl", lines)
    snapshot.refresh()


def _flag_counts():
    return len(message_flag_store.list_flags("mock-a")), len(checkpoint_flag_store.list_flags("mock-a"))


def test_the_prompt_and_the_estimate_hold_the_note_and_the_point(world, isolated_db, write_transcript):
    fake, use, _, _ = world
    _talk(isolated_db, write_transcript)
    use()
    point = handover_point.Point(message_index=1)
    plain = handover_service.plan("mock-a")["input_tokens"]

    estimate = handover_service.plan("mock-a", "finish the lexer", point)
    handover_service.run("mock-a", "finish the lexer", point)

    prompt = fake.calls[0][0]
    assert "stopped at this point:\nAssistant message: the lexer is half done" in prompt
    assert "The user's note:\nfinish the lexer" in prompt
    assert estimate["input_tokens"] == math.ceil(len(prompt) / 4) > plain


@pytest.mark.parametrize("kind", ["message", "checkpoint", "started"])
def test_a_handover_from_a_point_keeps_the_note_and_flags_the_point(world, isolated_db, write_transcript, kind):
    _, use, _, _ = world
    _talk(isolated_db, write_transcript)
    use()
    checkpoint = store.add_checkpoint("mock-a", "2024-01-01T10:00:00+00:00", "Lexer half done", "ledger", "ok", None, "")
    point = {
        "message": handover_point.Point(message_index=1),
        "checkpoint": handover_point.Point(checkpoint_id=checkpoint["id"]),
        "started": handover_point.Point(started=True),
    }[kind]

    result = handover_service.run("mock-a", "finish it", point)

    follow_up = follow_up_service.get_follow_up(result["follow_up"]["id"])
    assert (follow_up["kind"], follow_up["note"]) == ("handover", "finish it")
    assert [f["type"] for f in follow_up["flags"]] == ["message" if kind == "message" else "checkpoint"]
    assert sum(_flag_counts()) == 1
    with pytest.raises(Conflict, match="already flagged"):
        handover_service.plan("mock-a", "", point)
    with pytest.raises(Conflict, match="already flagged"):
        handover_service.run("mock-a", "", point)


def test_a_still_waiting_handover_takes_the_new_note_and_point(world, isolated_db, write_transcript):
    _, use, _, _ = world
    _talk(isolated_db, write_transcript)
    use()
    first = handover_service.run("mock-a", "first note")["follow_up"]["id"]

    second = handover_service.run("mock-a", "second note", handover_point.Point(message_index=1))["follow_up"]["id"]

    follow_up = follow_up_service.get_follow_up(first)
    assert second == first and follow_up["note"] == "second note" and len(follow_up["flags"]) == 1
    handover_service.run("mock-a")  # no note this time: the last one stays
    assert follow_up_service.get_follow_up(first)["note"] == "second note"


def test_a_failed_run_leaves_no_flag_and_no_follow_up(world, isolated_db, write_transcript):
    fake, use, _, _ = world
    _talk(isolated_db, write_transcript)
    use()
    fake.error = ClaudeRunFailed("Claude did not answer in time. Retry later.")

    with pytest.raises(Conflict):
        handover_service.run("mock-a", "n", handover_point.Point(message_index=1))

    assert _flag_counts() == (0, 0) and store.list_follow_ups() == []


def test_a_follow_up_that_cannot_be_made_keeps_the_handover_and_leaves_no_flag(
    world, isolated_db, write_transcript, monkeypatch
):
    _, use, _, _ = world
    _talk(isolated_db, write_transcript)
    use()

    def locked(*args, **kwargs):
        raise sqlite3.OperationalError("locked")

    monkeypatch.setattr(message_flag_store, "insert_flag", locked)

    result = handover_service.run("mock-a", "n", handover_point.Point(message_index=1))

    assert result["follow_up"] == {"error": "The follow-up could not be created."}
    assert store.latest_handover("mock-a")["text"] == ANSWER
    assert _flag_counts() == (0, 0) and store.list_follow_ups() == []


def test_a_point_flagged_while_claude_wrote_keeps_that_flag_and_still_makes_the_follow_up(
    world, isolated_db, write_transcript
):
    fake, use, _, _ = world
    _talk(isolated_db, write_transcript)
    use()

    def flag_meanwhile(prompt, model="haiku"):
        message_flag_service.flag_message("mock-a", 1, "bookmark")
        return ANSWER

    fake.ask = flag_meanwhile

    result = handover_service.run("mock-a", "n", handover_point.Point(message_index=1))

    follow_up = follow_up_service.get_follow_up(result["follow_up"]["id"])
    assert (follow_up["kind"], follow_up["note"], follow_up["flags"]) == ("handover", "n", [])
    assert _flag_counts() == (1, 0)


def test_an_unknown_point_is_not_found_and_nothing_runs(world, isolated_db, write_transcript):
    fake, use, _, _ = world
    _talk(isolated_db, write_transcript)
    use()
    for point in (handover_point.Point(message_index=50), handover_point.Point(checkpoint_id=50)):
        with pytest.raises(NotFound):
            handover_service.run("mock-a", "", point)
    assert fake.calls == []
