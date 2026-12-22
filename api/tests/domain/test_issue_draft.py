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


MESSAGE = FlagContext(
    title="Release lib 2.1", project="lib", branch="main", why="ship it",
    message_role="assistant", message_at=datetime(2026, 12, 15, 0, 58), message_excerpt="The loop never ends.",
)


def test_a_message_flag_names_the_message_its_role_and_time_in_the_prompt_and_body():
    drafted = issue_draft.build("Loop is wrong.", MESSAGE, WHEN)
    line = 'Assistant message at Tue 15 Dec at 00:58: "The loop never ends."'
    assert f"About the message: {line}" in drafted.prompt
    assert f"## The message\n{line}" in drafted.issue_body


def test_a_message_flag_says_found_in_at_the_message_time_not_the_flag_time():
    drafted = issue_draft.build("Loop is wrong.", MESSAGE, WHEN)
    assert 'Found in: "Release lib 2.1" (lib, main) at 00:58.' in drafted.prompt
    assert 'Session "Release lib 2.1" (lib, main), Tue 15 Dec at 00:58.' in drafted.issue_body
    assert "01:10" not in drafted.prompt and "01:10" not in drafted.issue_body


def test_a_message_without_a_time_still_names_its_role():
    context = FlagContext(title="t", message_role="user", message_excerpt="hi")
    assert 'About the message: User message: "hi"' in issue_draft.build("x", context, WHEN).prompt


def test_a_flag_without_a_message_names_none():
    drafted = issue_draft.build("Loop is wrong.", CONTEXT, WHEN)
    assert "About the message" not in drafted.prompt and "## The message" not in drafted.issue_body
