"""The checkpoint summariser with a fake model: no test starts `claude`."""

import json
import math
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.infra.claude_cli import ClaudeRunFailed
from app.repositories import session_log_store as store
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import paths, snapshot
from app.services import checkpoint_service
from app.services.errors import Conflict, EstimateFailed, Forbidden, InvalidInput, NotFound
from test_api_data import _use_live


class FakeCli:
    def __init__(self, answers=None, error=None):
        self.answers, self.error, self.prompts = list(answers or []), error, []

    def ask(self, prompt, model="haiku"):
        self.prompts.append(prompt)
        if self.error:
            raise self.error
        return self.answers.pop(0) if self.answers else "A summary."


def _ts(**delta):
    return (datetime.now(timezone.utc) - timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _line(role, text, ts, sid):
    entry = {"type": role, "timestamp": ts, "cwd": "/h/alpha", "sessionId": sid, "message": {"content": text}}
    if role == "assistant":
        entry["message"] = {"role": "assistant", "content": [{"type": "text", "text": text}]}
    return entry


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    fake = FakeCli()
    monkeypatch.setattr(checkpoint_service, "cli", fake)
    _use_live(monkeypatch, [])

    def add(sid, lines, hours_ago=1):
        folder = paths.sanitize_project_path("/h/alpha")
        file = isolated_db / "projects" / folder / f"{sid}.jsonl"
        write_transcript(file, [_line(r, t, _ts(hours=hours_ago), sid) for r, t in lines])
        snapshot.refresh()
        return file

    return fake, add


def test_a_session_with_new_text_gets_an_ok_checkpoint(world):
    fake, add = world
    add("mock-a", [("user", "build the parser"), ("assistant", "done, tests pass")])

    written = checkpoint_service.run("mock-a")

    assert (written["session_id"], written["state"], written["source"], written["through_line"]) == (
        "mock-a", "ok", "ledger", 2
    )
    assert "build the parser" in fake.prompts[0] and "Assistant: done, tests pass" in fake.prompts[0]


def test_nothing_new_means_no_call(world):
    fake, add = world
    add("mock-a", [("user", "hello")])
    checkpoint_service.run("mock-a")
    with pytest.raises(Conflict):
        checkpoint_service.run("mock-a")
    assert len(fake.prompts) == 1


def test_the_next_run_covers_only_new_lines_and_the_previous_summary(world):
    fake, add = world
    file = add("mock-a", [("user", "first topic")])
    checkpoint_service.run("mock-a")
    with file.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(_line("user", "second topic", _ts(minutes=5), "mock-a")) + "\n")

    checkpoint_service.run("mock-a")

    assert "second topic" in fake.prompts[1] and "first topic" not in fake.prompts[1]
    assert "Previous checkpoint:\nA summary." in fake.prompts[1]


def test_a_failure_is_stored_without_a_position_and_the_lines_are_tried_again(world):
    fake, add = world
    add("mock-a", [("user", "hello")])
    fake.error = ClaudeRunFailed("Claude could not be reached.")

    failed = checkpoint_service.run("mock-a")
    assert (failed["state"], failed["error"], failed["through_line"]) == ("failed", "Claude could not be reached.", None)

    # The same failure again adds no row.
    checkpoint_service.run("mock-a")
    assert len(store.list_checkpoints("mock-a")) == 1

    fake.error = None
    ok = checkpoint_service.run("mock-a")
    assert ok["state"] == "ok" and ok["through_line"] == 1
    assert [c["state"] for c in store.list_checkpoints("mock-a")] == ["ok", "failed"]


def test_run_runs_one_session_now(world):
    fake, add = world
    add("mock-a", [("user", "hello")])
    fake.error = ClaudeRunFailed("no")
    checkpoint_service.run("mock-a")
    fake.error = None

    assert checkpoint_service.run("mock-a")["state"] == "ok"


def test_run_with_nothing_new_is_a_conflict_and_unknown_is_not_found(world):
    fake, add = world
    add("mock-a", [("user", "hello")])
    checkpoint_service.run("mock-a")
    with pytest.raises(Conflict):
        checkpoint_service.run("mock-a")
    with pytest.raises(NotFound):
        checkpoint_service.run("nope")


def _live(session_id):
    return ClaudeSession(
        pid=7, session_id=session_id, cwd="/h/alpha", name="n", status="busy", kind="interactive",
        entrypoint="cli", version="2", started_at=None, updated_at=None, status_updated_at=None, raw={},
    )


def test_a_session_note_rules(world, monkeypatch):
    _, add = world
    add("mock-a", [("user", "hello")])
    _use_live(monkeypatch, [_live("mock-a")])

    saved = checkpoint_service.log_session_note("mock-a", " note ", local=True, claimed_session="mock-a")
    assert (saved["source"], saved["state"], saved["summary"]) == ("session", "ok", "note")
    with pytest.raises(Forbidden):
        checkpoint_service.log_session_note("mock-a", "x", local=False)
    with pytest.raises(Forbidden):
        checkpoint_service.log_session_note("mock-a", "x", local=True, claimed_session="mock-b")
    with pytest.raises(InvalidInput):
        checkpoint_service.log_session_note("mock-a", " ", local=True)
    with pytest.raises(InvalidInput):
        checkpoint_service.log_session_note("mock-a", "x" * 3000, local=True)
    _use_live(monkeypatch, [])
    with pytest.raises(InvalidInput):
        checkpoint_service.log_session_note("mock-a", "x", local=True)


def test_a_session_note_does_not_move_the_summary_position(world, monkeypatch):
    fake, add = world
    add("mock-a", [("user", "hello")])
    _use_live(monkeypatch, [_live("mock-a")])
    checkpoint_service.log_session_note("mock-a", "my note", local=True)
    checkpoint_service.run("mock-a")
    assert "hello" in fake.prompts[0] and "Previous checkpoint" not in fake.prompts[0]


def test_plan_equals_the_prompt_the_run_sends_and_calls_no_claude(world):
    fake, add = world
    add("mock-a", [("user", "build the parser"), ("assistant", "done, tests pass")])

    estimate = checkpoint_service.plan("mock-a")
    assert fake.prompts == []
    checkpoint_service.run("mock-a")

    assert estimate == {
        "model": "haiku", "input_tokens": math.ceil(len(fake.prompts[0]) / 4), "reply_cap_tokens": 300,
        "nothing_new": False,
    }
    assert "300 tokens" in fake.prompts[0]


def test_plan_caps_the_input_at_about_7500_tokens(world):
    _, add = world
    add("mock-a", [("user", f"{n:03d} " + "z" * 1990) for n in range(40)])  # 80,000 characters

    tokens = checkpoint_service.plan("mock-a")["input_tokens"]

    assert 7_500 <= tokens <= 7_500 + 200


def test_plan_says_nothing_new_and_an_unreadable_transcript_is_an_estimate_failure(world, monkeypatch):
    fake, add = world
    file = add("mock-a", [("user", "hello")])
    checkpoint_service.run("mock-a")

    assert checkpoint_service.plan("mock-a") == {
        "model": "haiku", "input_tokens": 0, "reply_cap_tokens": 300, "nothing_new": True,
    }
    with pytest.raises(NotFound):
        checkpoint_service.plan("nope")
    monkeypatch.setattr(type(file), "read_text", lambda self, *a, **k: (_ for _ in ()).throw(OSError("gone")))
    with pytest.raises(EstimateFailed):
        checkpoint_service.plan("mock-a")
