import pytest

from app.domain.session_status import SessionStatus, status_from_registry, waiting_label


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("busy", SessionStatus.WORKING),
        ("shell", SessionStatus.WORKING_IN_BACKGROUND),
        ("idle", SessionStatus.YOUR_TURN),
        ("waiting", SessionStatus.NEEDS_YOU),
        ("sleeping", SessionStatus.UNKNOWN),
        ("", SessionStatus.UNKNOWN),
        (None, SessionStatus.ENDED),
    ],
)
def test_registry_word_maps_to_a_typed_status(raw, expected):
    assert status_from_registry(raw).status is expected


def test_unknown_keeps_its_raw_text_as_the_label():
    info = status_from_registry("sleeping")
    assert (info.label, info.raw) == ("sleeping", "sleeping")


@pytest.mark.parametrize(
    "waiting_for, label",
    [("permission prompt", "Needs permission"), ("input needed", "Has a question"), ("plan review", "plan review")],
)
def test_waiting_labels(waiting_for, label):
    assert status_from_registry("waiting", waiting_for).label == label
    assert waiting_label(waiting_for) == label


def test_waiting_without_a_reason_is_needs_you():
    assert status_from_registry("waiting").label == "Needs you"


@pytest.mark.parametrize("raw", ["busy", "shell", "idle", "sleeping"])
def test_a_pending_prompt_beats_every_other_status(raw):
    assert status_from_registry(raw, pending_prompt=True).status is SessionStatus.NEEDS_YOU


def test_handover_only_replaces_your_turn():
    assert status_from_registry("idle", handed_over=True).status is SessionStatus.HANDED_OVER
    assert status_from_registry("busy", handed_over=True).status is SessionStatus.WORKING
    assert status_from_registry("shell", handed_over=True).status is SessionStatus.WORKING_IN_BACKGROUND


def test_every_status_value_is_in_the_closed_set():
    assert {s.value for s in SessionStatus} == {
        "working", "working-in-background", "needs-you", "your-turn", "handed-over", "ended", "unknown",
    }


def test_a_handover_is_current_until_the_session_changes_after_it():
    from app.domain.session_status import handover_is_current

    assert handover_is_current("2026-01-01T10:00:00+00:00", "2026-01-01T09:59:00+00:00")
    assert not handover_is_current("2026-01-01T10:00:00+00:00", "2026-01-01T10:05:00+00:00")
    assert handover_is_current("2026-01-01T10:00:00+00:00", None)
    assert handover_is_current("not a time", "2026-01-01T10:05:00+00:00")
    assert handover_is_current("2026-01-01T10:00:00Z", "2026-01-01T10:00:00")  # naive counts as UTC
