import pytest

from app.domain.session_status import (
    ONGOING,
    SessionStatus,
    claude_call_block_reason,
    resolve_status,
    status_from_registry,
    waiting_label,
)

S = SessionStatus


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("busy", S.WORKING),
        ("shell", S.WORKING_IN_BACKGROUND),
        ("idle", S.YOUR_TURN),
        ("waiting", S.NEEDS_YOU),
        ("sleeping", None),
        ("", None),
        (None, S.ENDED),
    ],
)
def test_registry_word_maps_to_a_typed_status(raw, expected):
    assert status_from_registry(raw).status is expected


def test_an_unlisted_word_has_no_status_and_keeps_its_raw_text():
    info = status_from_registry("sleeping")
    assert (info.status, info.label, info.raw) == (None, "sleeping", "sleeping")


def test_the_status_set_has_no_unknown():
    assert {s.value for s in S} == {
        "working", "working-in-background", "needs-you", "your-turn", "handed-over", "ended",
    }


@pytest.mark.parametrize(
    "waiting_for, tool, label",
    [
        ("permission prompt", "Bash", "Needs decision: Bash"),
        ("permission prompt", "", "Needs decision"),
        ("Permission Prompt", "  ", "Needs decision"),
        ("input needed", "", "Asking a question"),
        ("input needed", "AskUserQuestion", "Asking a question"),
        ("plan review", "", "plan review"),
    ],
)
def test_waiting_labels(waiting_for, tool, label):
    assert waiting_label(waiting_for, tool) == label
    assert status_from_registry("waiting", waiting_for, tool_name=tool).label == label


def test_waiting_without_a_reason_is_needs_you():
    assert status_from_registry("waiting").label == "Needs you"


@pytest.mark.parametrize("raw", ["busy", "shell", "idle", "sleeping"])
def test_a_pending_prompt_beats_every_other_status(raw):
    info = status_from_registry(raw, "permission prompt", pending_prompt=True, tool_name="Edit")
    assert (info.status, info.label) == (S.NEEDS_YOU, "Needs decision: Edit")


def test_a_pending_prompt_beats_an_open_handover():
    assert status_from_registry("idle", pending_prompt=True, handed_over=True).status is S.NEEDS_YOU


def test_a_running_handed_over_session_is_handed_over_only_when_idle():
    assert status_from_registry("idle", handed_over=True).status is S.HANDED_OVER
    assert status_from_registry("busy", handed_over=True).status is S.WORKING  # a resumed turn
    assert status_from_registry("shell", handed_over=True).status is S.WORKING_IN_BACKGROUND
    assert status_from_registry("waiting", handed_over=True).status is S.NEEDS_YOU


def test_a_session_with_an_unlisted_word_has_no_status_even_with_a_handover():
    assert status_from_registry("sleeping", handed_over=True).status is None


def test_a_process_less_session_is_handed_over_or_ended():
    assert status_from_registry(None, handed_over=True).status is S.HANDED_OVER
    assert status_from_registry(None).status is S.ENDED


@pytest.mark.parametrize(
    "running_status, running, handover_open, expected",
    [
        (S.NEEDS_YOU, True, True, S.NEEDS_YOU),
        (S.WORKING, True, True, S.WORKING),
        (S.WORKING_IN_BACKGROUND, True, True, S.WORKING_IN_BACKGROUND),
        (S.YOUR_TURN, True, True, S.HANDED_OVER),
        (S.YOUR_TURN, True, False, S.YOUR_TURN),
        (None, True, True, None),
        (None, True, False, None),
        (None, False, True, S.HANDED_OVER),
        (None, False, False, S.ENDED),
        (S.WORKING, False, True, S.HANDED_OVER),  # the running status means nothing without a process
    ],
)
def test_resolve_status(running_status, running, handover_open, expected):
    assert resolve_status(running_status, running, handover_open) is expected


def test_ongoing_is_exactly_the_four_active_statuses():
    assert ONGOING == {S.WORKING, S.WORKING_IN_BACKGROUND, S.NEEDS_YOU, S.YOUR_TURN}


@pytest.mark.parametrize(
    "status, reason",
    [
        (S.WORKING, "A turn is running. Wait until it ends."),
        (S.WORKING_IN_BACKGROUND, "A turn is running. Wait until it ends."),
        ("working", "A turn is running. Wait until it ends."),
        (S.NEEDS_YOU, "Answer the question first."),
        ("needs-you", "Answer the question first."),
        (None, "Status could not be read."),
        (S.YOUR_TURN, None),
        (S.HANDED_OVER, None),
        ("handed-over", None),
        (S.ENDED, None),
        ("ended", None),
    ],
)
def test_claude_call_block_reason(status, reason):
    assert claude_call_block_reason(status) == reason
