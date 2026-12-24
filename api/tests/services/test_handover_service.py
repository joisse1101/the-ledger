"""The handover writer with a fake model and a throwaway project-memory folder: no test starts `claude`
and none touches the real ~/.claude."""

import math
import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.infra.claude_cli import ClaudeRunFailed
from app.repositories import session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import paths, snapshot
from app.services import handover_service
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


def test_the_resume_prompt_names_the_file_with_the_home_as_tilde_and_the_follow_up(world, monkeypatch, tmp_path):
    from app.services import handover_files, session_log_service
    _, use, add, _ = world
    add("mock-a")
    use()
    handover_service.run("mock-a")
    monkeypatch.setattr(handover_files.Path, "home", staticmethod(lambda: paths.projects_dir().parent.parent))

    view = session_log_service.get_handover("mock-a")

    lines = view["resume_prompt"].splitlines()
    assert lines[0] == "Resume the work from the handover in my project memory:"
    assert lines[1].startswith("~/") and lines[1].endswith(view["pointer"]) and "alice" not in lines[1]
    number = view["follow_up"]["id"]
    assert lines[2] == f"Read the handover, then continue where it stops (Ledger follow-up FU-{number})."
    assert ANSWER.splitlines()[0] not in view["resume_prompt"]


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


def test_the_session_card_summary_names_the_follow_up_and_who_picked_it_up(world):
    from app.services import follow_up_service, session_log_service
    _, use, add, _ = world
    add("mock-a"), add("mock-b")
    use()
    follow_up_id = handover_service.run("mock-a")["follow_up"]["id"]
    assert session_log_service.handover_summary("mock-a")["status"] == "handed-over"

    follow_up_service.link(follow_up_id, "mock-b")

    summary = session_log_service.handover_summary("mock-a")
    assert summary["status"] == "ended"
    assert (summary["handover_follow_up"]["id"], summary["handover_follow_up"]["role"]) == (follow_up_id, "origin")
    assert summary["handover_trace"]["picked_up_in"]["session_id"] == "mock-b"
    assert summary["handover_trace"]["written_at"] and summary["handover_trace"]["picked_up_at"]
    card = {c["session_id"]: c for c in session_log_service.get_timeline(months=["2024-01"])["cards"]}["mock-b"]
    assert card["handover_follow_up"]["role"] == "carrier"


def test_a_run_counts_messages_the_snapshot_has_not_scanned_yet(world, isolated_db):
    _, use, add, _ = world
    add("mock-a")
    use(_session("mock-a"))
    path = isolated_db / "projects" / paths.sanitize_project_path(CWD) / "mock-a.jsonl"
    with path.open("a", encoding="utf-8") as f:
        f.write('{"type": "user", "sessionId": "mock-a", "message": {"content": "more"}}\n')

    handover_service.run("mock-a")

    assert store.latest_handover("mock-a")["message_count"] == 2
