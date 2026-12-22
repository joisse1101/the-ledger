"""The in-memory Claude run registry: start, double start, failure and the state after completion."""

import threading

import pytest

from app.services import claude_run_service as runs
from app.services.errors import Conflict


def test_a_started_run_is_running_then_done_with_its_result():
    gate = threading.Event()
    started = runs.start("mock-a", "handover", "sonnet", lambda: gate.wait(5) and {"ok": 1})
    assert (started["state"], started["action"], started["model"]) == ("running", "handover", "sonnet")
    assert runs.get("mock-a")["state"] == "running"
    gate.set()
    runs.wait("mock-a")
    done = runs.get("mock-a")
    assert done["state"] == "done" and done["result"] == {"ok": 1} and done["finished_at"] and "error" not in done


def test_the_estimate_given_at_start_is_kept_on_the_run_through_to_done():
    started = runs.start("mock-a", "summarise", "haiku", lambda: None, input_tokens=6800)
    assert started["input_tokens"] == 6800
    runs.wait("mock-a")
    assert runs.get("mock-a")["input_tokens"] == 6800
    runs.start("mock-b", "summarise", "haiku", lambda: None)
    runs.wait("mock-b")
    assert "input_tokens" not in runs.get("mock-b")


def test_a_second_start_for_the_same_key_is_409_already_running_but_another_key_is_fine():
    gate = threading.Event()
    runs.start("mock-a", "summarise", "haiku", lambda: gate.wait(5))
    with pytest.raises(Conflict, match="Already running."):
        runs.start("mock-a", "handover", "sonnet", lambda: None)
    runs.start("mock-b", "summarise", "haiku", lambda: None)
    gate.set()
    runs.wait_all()


def test_a_failing_run_records_its_reason():
    def boom():
        raise Conflict("Claude did not answer.")

    runs.start("mock-a", "handover", "sonnet", boom)
    runs.wait("mock-a")
    failed = runs.get("mock-a")
    assert (failed["state"], failed["error"]) == ("failed", "Claude did not answer.")
    assert failed["finished_at"] and "result" not in failed


def test_the_finished_entry_stays_until_the_next_run_replaces_it():
    runs.start("mock-a", "summarise", "haiku", lambda: "x")
    runs.wait("mock-a")
    assert runs.get("mock-a")["state"] == "done" and runs.get("mock-a")["state"] == "done"
    runs.start("mock-a", "handover", "sonnet", lambda: "y")
    runs.wait("mock-a")
    assert runs.get("mock-a")["action"] == "handover"
    assert runs.get("mock-none") is None


def test_progress_is_kept_for_a_running_batch():
    gate = threading.Event()
    runs.start(runs.REPORT_KEY, "summarise-missing", "haiku", lambda: gate.wait(5), progress={"done": 0, "total": 2, "failed": []})
    runs.set_progress(runs.REPORT_KEY, {"done": 1, "total": 2, "failed": []})
    assert runs.get(runs.REPORT_KEY)["progress"] == {"done": 1, "total": 2, "failed": []}
    gate.set()
    runs.wait_all()
