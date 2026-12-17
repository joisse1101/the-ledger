"""The prompt and issue drafts made from a flag."""

from datetime import datetime

from app.domain import issue_draft
from app.domain.issue_draft import FlagContext

WHEN = datetime(2026, 12, 15, 1, 10)
CONTEXT = FlagContext(title="Release lib 2.1", project="lib", branch="main", why="ship the release")


def test_the_title_is_the_first_sentence_of_the_note():
    assert issue_draft.title_from_note("Focus ring is missing. Keyboard focus is invisible.") == "Focus ring is missing"


def test_a_long_note_gives_a_short_title():
    title = issue_draft.title_from_note("x" * 200)
    assert len(title) == issue_draft.MAX_TITLE and title.endswith("…")


def test_an_empty_note_gives_an_empty_title():
    assert issue_draft.title_from_note("  ") == ""


def test_the_prompt_names_the_session_the_time_and_the_note():
    drafted = issue_draft.build("Focus ring is missing.", CONTEXT, WHEN)
    assert 'Found in: "Release lib 2.1" (lib, main) at 01:10.' in drafted.prompt
    assert "What was noticed: Focus ring is missing." in drafted.prompt
    assert drafted.prompt.endswith("Do not publish anything.")


def test_the_issue_body_has_sections_and_the_session_start_reason():
    body = issue_draft.build("Bug.", CONTEXT, WHEN).issue_body
    assert body.startswith("## What happens\nBug.")
    assert 'Session "Release lib 2.1" (lib, main), Tue 15 Dec at 01:10.' in body
    assert "ship the release" in body


def test_without_a_session_the_drafts_do_not_name_one():
    drafted = issue_draft.build("Bug.", None, WHEN)
    assert "Found in" not in drafted.prompt and "Found in" not in drafted.issue_body


def test_the_same_input_gives_the_same_drafts():
    assert issue_draft.build("Bug.", CONTEXT, WHEN) == issue_draft.build("Bug.", CONTEXT, WHEN)
