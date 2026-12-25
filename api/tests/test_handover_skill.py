"""hooks/ledgerSkills/handover/SKILL.md: what the installer, the backend and the page rely on in it."""

import re
from pathlib import Path

from app.services import handover_service

SKILL = Path(__file__).resolve().parents[2] / "hooks" / "ledgerSkills" / "handover" / "SKILL.md"
MARKER = "<!-- ledger-skill: handover -->"


def _parts() -> tuple[list[str], str]:
    """The frontmatter's lines and the body."""
    _, frontmatter, body = SKILL.read_text(encoding="ascii").split("---\n", 2)
    return frontmatter.splitlines(), body


def test_the_frontmatter_names_the_command_and_keeps_claude_from_starting_it():
    frontmatter, _ = _parts()

    assert "name: handover" in frontmatter
    assert "disable-model-invocation: true" in frontmatter
    assert any(line.startswith("argument-hint:") for line in frontmatter)


def test_the_marker_is_alone_on_the_first_line_of_the_body():
    _, body = _parts()

    assert body.splitlines()[0] == MARKER


def test_the_body_uses_the_session_id_the_note_and_the_tool():
    _, body = _parts()

    for name in ("${CLAUDE_SESSION_ID}", "$ARGUMENTS", "save_handover", "session_id", "file_name", "MEMORY.md"):
        assert name in body


def test_the_file_has_the_sections_of_the_ledgers_own_handovers():
    _, body = _parts()

    expected = re.findall(r"'(## [^']+)'", handover_service._INSTRUCTIONS)

    assert len(expected) == 5
    assert [line for line in body.splitlines() if line in expected] == expected


def test_the_length_limit_is_the_one_the_ledger_holds_a_handover_to():
    _, body = _parts()

    assert f"under {handover_service.MAX_HANDOVER_CHARS} characters" in body
