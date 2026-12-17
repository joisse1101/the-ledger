"""The handover writer with a fake model and a throwaway project-memory folder: no test starts `claude`
and none touches the real ~/.claude."""

from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.infra.claude_cli import ClaudeRunFailed
from app.repositories import session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import paths, snapshot
from app.services import handover_service
from app.services.errors import Conflict, NotFound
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


def test_a_session_idle_long_enough_gets_a_handover_in_the_table_and_in_memory(world):
    fake, use, add, memory = world
    add("mock-a")
    use(_session("mock-a", minutes_ago=30))

    written = handover_service.run_due()

    assert [w["session_id"] for w in written] == ["mock-a"]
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
    handover_service.retry("mock-a")
    store_pointer = store.latest_handover("mock-a")["pointer"]
    handover_service.retry("mock-a")  # same file name: the index line is not added twice
    index = (memory / "MEMORY.md").read_text(encoding="utf-8")
    assert index.startswith("- [Other](other.md) - keep me\n") and index.count(f"({store_pointer})") == 1


def test_a_session_not_idle_long_enough_or_not_idle_is_left_alone(world):
    fake, use, add, _ = world
    add("mock-a"), add("mock-b"), add("mock-c")
    use(_session("mock-a", minutes_ago=5), _session("mock-b", status="busy", minutes_ago=90), _session("mock-c", status="shell", minutes_ago=90))
    assert handover_service.run_due() == [] and fake.calls == []


def test_the_minutes_setting_decides(world, isolated_settings):
    fake, use, add, _ = world
    add("mock-a")
    use(_session("mock-a", minutes_ago=30))
    from app.services import settings_service
    settings_service.save_settings(None, None, raw_handover_minutes=45)
    assert handover_service.run_due() == []
    settings_service.save_settings(None, None, raw_handover_minutes=10)
    assert len(handover_service.run_due()) == 1


def test_a_handed_over_session_is_not_written_again(world):
    fake, use, add, _ = world
    add("mock-a")
    use(_session("mock-a", minutes_ago=30))
    # The live snapshot of production knows its handovers; the test one is told here.
    monkey = deps.live
    handover_service.run_due()
    monkey._handover_times = lambda ids: {i: store.latest_handover(i)["created_at"] for i in ids if store.latest_handover(i)}
    monkey._computed_at = None
    assert handover_service.run_due() == []
    assert len(fake.calls) == 1


def test_a_failure_is_recorded_once_and_not_retried_by_the_timer(world):
    fake, use, add, memory = world
    fake.error = ClaudeRunFailed("Sign in to Claude Code, then Retry.")
    add("mock-a")
    use(_session("mock-a", minutes_ago=30))

    assert handover_service.run_due() == []
    assert store.handover_failures(["mock-a"])["mock-a"]["error"] == "Sign in to Claude Code, then Retry."
    assert store.latest_handover("mock-a") is None and not memory.exists()
    assert handover_service.run_due() == [] and len(fake.calls) == 1


def test_retry_writes_now_clears_the_failure_and_ignores_the_wait(world):
    fake, use, add, _ = world
    add("mock-a")
    use(_session("mock-a", minutes_ago=2))
    store.record_handover_failure("mock-a", datetime.now(timezone.utc).isoformat(), "old")

    saved = handover_service.retry("mock-a")

    assert saved["text"] == ANSWER and store.handover_failures(["mock-a"]) == {}


def test_a_failed_retry_says_why(world):
    fake, use, add, _ = world
    fake.error = ClaudeRunFailed("Claude did not answer in time. Retry later.")
    add("mock-a")
    use(_session("mock-a"))
    with pytest.raises(Conflict, match="did not answer"):
        handover_service.retry("mock-a")


def test_retry_needs_a_live_session_that_waits_for_you(world):
    _, use, add, _ = world
    add("mock-a"), add("mock-b")
    use(_session("mock-a", status="busy"))
    with pytest.raises(Conflict):
        handover_service.retry("mock-a")
    with pytest.raises(NotFound):
        handover_service.retry("mock-b")


def test_an_unwritable_memory_folder_still_saves_the_handover(world, monkeypatch):
    _, use, add, memory = world
    add("mock-a")
    use(_session("mock-a"))
    memory.write_text("a file where the folder should be", encoding="utf-8")

    handover_service.retry("mock-a")

    assert store.latest_handover("mock-a")["pointer"] == ""
