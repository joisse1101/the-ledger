"""Which session a handover is suggested to have gone to."""

from datetime import datetime, timedelta, timezone

from app.domain.continuation import Candidate, Handover, Match, best_match

WRITTEN = datetime(2024, 1, 1, 10, tzinfo=timezone.utc)


def _handover(**changes) -> Handover:
    fields = {"session_id": "mock-old", "project": "alpha", "written_at": WRITTEN,
              "files": frozenset({"a.py", "b.py"})}
    return Handover(**{**fields, **changes})


def _candidate(session_id: str, hours: float = 1, files=("a.py",), project="alpha", is_child=False) -> Candidate:
    return Candidate(session_id, project, WRITTEN + timedelta(hours=hours), frozenset(files), is_child)


def test_the_most_shared_files_win():
    candidates = [_candidate("mock-one", 1), _candidate("mock-two", 2, ("a.py", "b.py", "c.py"))]
    assert best_match(_handover(), candidates) == Match("mock-two", frozenset({"a.py", "b.py"}))


def test_a_tie_goes_to_the_one_that_started_first():
    candidates = [_candidate("mock-late", 2), _candidate("mock-early", 1)]
    assert best_match(_handover(), candidates).session_id == "mock-early"


def test_nothing_without_a_shared_file():
    assert best_match(_handover(), [_candidate("mock-one", files=("c.py",))]) is None
    assert best_match(_handover(files=frozenset()), [_candidate("mock-one")]) is None


def test_another_project_is_not_suggested():
    assert best_match(_handover(), [_candidate("mock-one", project="beta")]) is None


def test_a_session_started_before_the_handover_or_with_no_start_is_not_suggested():
    unknown = Candidate("mock-none", "alpha", None, frozenset({"a.py"}))
    assert best_match(_handover(), [_candidate("mock-before", -1), _candidate("mock-at", 0), unknown]) is None


def test_a_child_session_the_handed_over_one_and_a_dismissed_one_are_not_suggested():
    candidates = [_candidate("mock-child", is_child=True), _candidate("mock-old"), _candidate("mock-no")]
    assert best_match(_handover(passed_over=frozenset({"mock-no"})), candidates) is None
