"""TaskBook: the host's list of a session's background tasks, from the SDK's task messages."""

from app.core.terminal_host import MAX_BACKGROUND_TASKS
from app.terminal_host.tasks import TaskBook
from terminal_host_fakes import (
    task_notification_message,
    task_progress_message,
    task_started_message,
    task_updated_message,
)

SID = "mock-session"


class Clock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        self.now += 1.0
        return self.now


def _book() -> TaskBook:
    return TaskBook(clock=Clock())


def _start(book: TaskBook, task_id: str, **kwargs) -> bool:
    return book.on_started(task_started_message(task_id, SID, **kwargs))


def _items(book: TaskBook) -> dict:
    return {item["id"]: item for item in book.snapshot()[0]}


def _state(book: TaskBook, task_id: str) -> str:
    return _items(book)[task_id]["state"]


# host keeps a list


def test_task_starts_running_then_done_after_notification():
    book = _book()
    assert _start(book, "t1") is True
    assert _state(book, "t1") == "running"
    assert book.on_ended(task_notification_message("t1", SID, status="completed")) is True
    item = _items(book)["t1"]
    assert item["state"] == "done"
    assert item["end_status"] == "completed"
    assert item["ended_at"] > item["started_at"]
    assert item["output_file"] == "/mock/out/t1.log"


def test_task_ends_by_update_only_and_running_count_drops():
    book = _book()
    _start(book, "t1")
    _start(book, "t2")
    assert book.on_updated(task_updated_message("t2", SID, status="killed")) is True
    items = _items(book)
    assert items["t2"]["state"] == "done"
    assert items["t2"]["end_status"] == "killed"
    assert [i["state"] for i in book.snapshot()[0]].count("running") == 1


def test_stopped_counts_as_done_and_keeps_its_word():
    book = _book()
    _start(book, "t1")
    book.on_ended(task_notification_message("t1", SID, status="stopped"))
    assert _items(book)["t1"]["state"] == "done"
    assert _items(book)["t1"]["end_status"] == "stopped"


def test_paused_shows_waiting_and_running_again_after_update():
    book = _book()
    _start(book, "t1")
    assert book.on_updated(task_updated_message("t1", SID, status="paused")) is True
    assert _state(book, "t1") == "waiting"
    assert book.on_updated(task_updated_message("t1", SID, status="running")) is True
    assert _state(book, "t1") == "running"


def test_pending_shows_waiting():
    book = _book()
    _start(book, "t1")
    book.on_updated(task_updated_message("t1", SID, status="pending"))
    assert _state(book, "t1") == "waiting"


def test_failed_task_keeps_its_summary():
    book = _book()
    _start(book, "t1")
    book.on_ended(task_notification_message("t1", SID, status="failed", summary="Mock failure"))
    item = _items(book)["t1"]
    assert item["state"] == "failed"
    assert item["end_status"] == "failed"
    assert item["summary"] == "Mock failure"


def test_unknown_task_id_leaves_the_list_unchanged():
    book = _book()
    _start(book, "t1")
    before = book.snapshot()
    assert book.on_progress(task_progress_message("nope", SID, last_tool_name="Bash")) is False
    assert book.on_updated(task_updated_message("nope", SID, status="killed")) is False
    assert book.on_ended(task_notification_message("nope", SID)) is False
    assert book.snapshot() == before


def test_progress_records_last_tool_and_reports_no_change_for_the_same_tool():
    book = _book()
    _start(book, "t1")
    assert book.on_progress(task_progress_message("t1", SID, last_tool_name="Bash")) is True
    assert book.on_progress(task_progress_message("t1", SID, last_tool_name="Bash")) is False
    assert _items(book)["t1"]["last_tool"] == "Bash"


def test_update_without_status_changes_nothing():
    book = _book()
    _start(book, "t1")
    assert book.on_updated(task_updated_message("t1", SID)) is False


def test_snapshot_lists_tasks_in_start_order_with_every_field():
    book = _book()
    _start(book, "b")
    _start(book, "a")
    items, omitted = book.snapshot()
    assert [i["id"] for i in items] == ["b", "a"]
    assert omitted == 0
    assert set(items[0]) == {
        "id", "name", "description", "state", "end_status", "started_at", "ended_at", "last_tool", "summary",
        "output_file", "unfinished",
    }


def test_empty_book_snapshot_is_empty():
    assert _book().snapshot() == ([], 0)


# named after the sub-agent


def test_task_named_by_the_agent_call_it_matches():
    book = _book()
    book.remember_tool_use("toolu-1", "Agent", {"subagent_type": "test-runner"})
    _start(book, "t1", tool_use_id="toolu-1", task_type="local_agent", description="Run tests")
    item = _items(book)["t1"]
    assert item["name"] == "test-runner"
    assert item["description"] == "Run tests"


def test_task_tool_name_also_counts_as_an_agent_call():
    book = _book()
    book.remember_tool_use("toolu-1", "Task", {"subagent_type": "general-purpose"})
    _start(book, "t1", tool_use_id="toolu-1")
    assert _items(book)["t1"]["name"] == "general-purpose"


def test_started_message_subagent_type_wins_over_the_lookup():
    book = _book()
    book.remember_tool_use("toolu-1", "Agent", {"subagent_type": "from-call"})
    _start(book, "t1", tool_use_id="toolu-1", subagent_type="from-message")
    assert _items(book)["t1"]["name"] == "from-message"


def test_other_tool_calls_are_not_remembered():
    book = _book()
    book.remember_tool_use("toolu-1", "Bash", {"subagent_type": "nope"})
    _start(book, "t1", tool_use_id="toolu-1", task_type="local_bash")
    assert _items(book)["t1"]["name"] == "local_bash"


def test_task_without_agent_call_named_by_its_type():
    book = _book()
    _start(book, "t1", task_type="local_bash")
    assert _items(book)["t1"]["name"] == "local_bash"


def test_task_with_no_type_named_by_its_description():
    book = _book()
    _start(book, "t1", task_type=None, description="Mock job")
    assert _items(book)["t1"]["name"] == "Mock job"


def test_only_the_last_hundred_agent_calls_are_remembered():
    book = _book()
    for number in range(101):
        book.remember_tool_use(f"toolu-{number}", "Agent", {"subagent_type": f"type-{number}"})
    _start(book, "old", tool_use_id="toolu-0", task_type="local_agent")
    _start(book, "new", tool_use_id="toolu-100", task_type="local_agent")
    items = _items(book)
    assert items["old"]["name"] == "local_agent"
    assert items["new"]["name"] == "type-100"


# at most 20


def _fill(book: TaskBook, count: int = MAX_BACKGROUND_TASKS) -> None:
    for number in range(count):
        _start(book, f"t{number}")


def test_finished_task_stays_in_the_list():
    book = _book()
    _start(book, "t1")
    book.on_ended(task_notification_message("t1", SID))
    _start(book, "t2")
    assert _items(book)["t1"]["state"] == "done"


def test_oldest_done_task_makes_room():
    book = _book()
    _fill(book)
    for task_id in ("t5", "t3", "t9"):  # t3 is the oldest done task although t5 ended first
        book.on_ended(task_notification_message(task_id, SID))
    assert _start(book, "new") is True
    items, omitted = book.snapshot()
    ids = [i["id"] for i in items]
    assert len(ids) == MAX_BACKGROUND_TASKS
    assert "t3" not in ids and "t5" in ids and "t9" in ids
    assert ids[-1] == "new"
    assert omitted == 0


def test_failed_task_removed_last():
    book = _book()
    _fill(book)
    book.on_ended(task_notification_message("t7", SID, status="failed"))
    _start(book, "new")
    ids = [i["id"] for i in book.snapshot()[0]]
    assert "t7" not in ids
    assert "new" in ids


def test_done_task_goes_before_an_older_failed_one():
    book = _book()
    _fill(book)
    book.on_ended(task_notification_message("t1", SID, status="failed"))
    book.on_ended(task_notification_message("t8", SID, status="completed"))
    _start(book, "new")
    ids = [i["id"] for i in book.snapshot()[0]]
    assert "t8" not in ids and "t1" in ids


def test_twenty_first_task_left_out_when_all_are_active():
    book = _book()
    _fill(book)
    book.on_updated(task_updated_message("t4", SID, status="paused"))
    assert _start(book, "extra") is True
    items, omitted = book.snapshot()
    assert len(items) == MAX_BACKGROUND_TASKS
    assert "extra" not in [i["id"] for i in items]
    assert omitted == 1


def test_omitted_count_falls_when_the_unlisted_task_ends():
    book = _book()
    _fill(book)
    _start(book, "extra")
    assert book.on_ended(task_notification_message("extra", SID)) is True
    assert book.snapshot()[1] == 0


def test_omitted_count_falls_when_the_unlisted_task_ends_by_update():
    book = _book()
    _fill(book)
    _start(book, "extra")
    assert book.on_updated(task_updated_message("extra", SID, status="killed")) is True
    assert book.snapshot()[1] == 0


def test_non_terminal_update_for_an_unlisted_task_keeps_the_count():
    book = _book()
    _fill(book)
    _start(book, "extra")
    assert book.on_updated(task_updated_message("extra", SID, status="paused")) is False
    assert book.snapshot()[1] == 1


# unfinished


def test_mark_unfinished_marks_running_and_waiting_tasks():
    book = _book()
    _start(book, "run")
    _start(book, "wait")
    book.on_updated(task_updated_message("wait", SID, status="paused"))
    assert book.mark_unfinished() is True
    items = _items(book)
    assert items["run"]["unfinished"] is True and items["run"]["state"] == "running"
    assert items["wait"]["unfinished"] is True and items["wait"]["state"] == "waiting"


def test_mark_unfinished_leaves_done_and_failed_tasks_alone():
    book = _book()
    _start(book, "done")
    _start(book, "bad")
    _start(book, "run")
    book.on_ended(task_notification_message("done", SID))
    book.on_ended(task_notification_message("bad", SID, status="failed"))
    book.mark_unfinished()
    items = _items(book)
    assert items["done"]["unfinished"] is False and items["done"]["state"] == "done"
    assert items["bad"]["unfinished"] is False
    assert items["run"]["unfinished"] is True


def test_mark_unfinished_twice_reports_no_change_the_second_time():
    book = _book()
    _start(book, "run")
    assert book.mark_unfinished() is True
    assert book.mark_unfinished() is False


def test_mark_unfinished_without_active_tasks_reports_no_change():
    assert _book().mark_unfinished() is False
