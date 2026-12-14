"""ProjectInitStatus.complete: unknown on either command marks the entry incomplete."""

from app.domain.project_init import UNKNOWN, InitBlock, InitCheck, ProjectInitStatus


def _status(opsx: str, docs: str) -> ProjectInitStatus:
    return ProjectInitStatus(path="/app", opsx=InitCheck(opsx), docs=InitCheck(docs))


def test_is_complete_when_both_commands_have_a_status():
    assert _status("up-to-date", "not-applicable").complete is True


def test_is_incomplete_when_opsx_is_unknown():
    assert _status(UNKNOWN, "up-to-date").complete is False


def test_is_incomplete_when_docs_is_unknown():
    assert _status("outdated", UNKNOWN).complete is False


def test_a_check_has_no_blocks_by_default():
    assert InitCheck("up-to-date").blocks == ()
    assert InitCheck("outdated", (InitBlock("CLAUDE.md", None, "stale"),)).blocks[0].section is None
