"""Which files the scan records as edited by a session, and where they are stored."""

import json
import os
from pathlib import Path

import pytest

from app.repositories import claude_transcripts, settings_store
from app.repositories.db import connection, history, paths, scanner, snapshot

REPO = "C:\\mock\\the-ledger"
WORKTREE = f"{REPO}\\.trees\\fix-nav"
AT = "2024-01-01T10:00:0{}Z"


def _stored_paths() -> list[str]:
    with connection.connect_history() as conn:
        rows = conn.execute("SELECT path FROM session_edited_files WHERE session_id = 'mock-s1' ORDER BY path")
        return [row["path"] for row in rows]


def _line(kind: str, content: list[dict], cwd: str, second: int = 0) -> dict:
    return {
        "type": kind,
        "timestamp": AT.format(second),
        "cwd": cwd,
        "sessionId": "mock-s1",
        "message": {"role": kind, "content": content},
    }


def _call(tool_id: str, name: str, file: str, cwd: str = REPO, second: int = 0) -> dict:
    field = "notebook_path" if name == "NotebookEdit" else "file_path"
    block = {"type": "tool_use", "id": tool_id, "name": name, "input": {field: file}}
    return _line("assistant", [block], cwd, second)


def _result(tool_id: str, cwd: str = REPO, failed: bool = False) -> dict:
    block = {"type": "tool_result", "tool_use_id": tool_id, "content": "ok"}
    if failed:
        block["is_error"] = True
    return _line("user", [block], cwd)


def _done(tool_id: str, name: str, file: str, cwd: str = REPO, second: int = 0) -> list[dict]:
    return [_call(tool_id, name, file, cwd, second), _result(tool_id, cwd)]


def _transcript(isolated_db: Path, cwd: str, session: str = "mock-s1") -> Path:
    return isolated_db / "projects" / paths.sanitize_project_path(cwd) / f"{session}.jsonl"


def _files(row: dict) -> list[str]:
    return sorted(file["path"] for file in row["edited_files"])


@pytest.fixture
def scan(isolated_db, write_transcript):
    def _scan(lines: list[dict], cwd: str = REPO) -> dict:
        write_transcript(_transcript(isolated_db, cwd), lines)
        (row,) = scanner.scan_transcripts({})
        return row

    return _scan


@pytest.mark.parametrize("tool", ["Edit", "Write", "MultiEdit", "NotebookEdit"])
def test_each_editing_tool_is_recorded(scan, tool):
    row = scan(_done("t1", tool, f"{REPO}\\web\\App.tsx", second=3))
    assert row["edited_files"] == [{"path": "web/App.tsx", "last_edited_at": "2024-01-01T10:00:03+00:00"}]


def test_a_read_and_a_shell_command_are_not_recorded(scan):
    lines = [*_done("t1", "Read", f"{REPO}\\a.py"), *_done("t2", "Bash", f"{REPO}\\b.py")]
    assert scan(lines)["edited_files"] == []


def test_a_failed_or_unanswered_call_does_not_count(scan):
    lines = [
        _call("t1", "Edit", f"{REPO}\\refused.py"),
        _result("t1", failed=True),
        _call("t2", "Write", f"{REPO}\\unanswered.py"),
        *_done("t3", "Edit", f"{REPO}\\done.py"),
    ]
    assert _files(scan(lines)) == ["done.py"]


def test_a_file_edited_twice_is_listed_once_with_the_later_time(scan):
    lines = [*_done("t1", "Edit", f"{REPO}\\a.py", second=5), *_done("t2", "Edit", f"{REPO}\\a.py", second=2)]
    assert scan(lines)["edited_files"] == [{"path": "a.py", "last_edited_at": "2024-01-01T10:00:05+00:00"}]


def test_a_subagent_edit_counts_for_its_session(isolated_db, write_transcript, scan):
    agent = _transcript(isolated_db, REPO).parent / "mock-s1" / "subagents" / "agent-mock.jsonl"
    write_transcript(agent, [*_done("s1", "Write", f"{REPO}\\api\\sub.py"), _call("s2", "Edit", f"{REPO}\\x.py")])

    row = scan(_done("t1", "Edit", f"{REPO}\\main.py"))

    assert _files(row) == ["api/sub.py", "main.py"]
    # The second scan takes the subagent from its cache.
    (again,) = scanner.scan_transcripts({})
    assert _files(again) == ["api/sub.py", "main.py"]


def test_a_worktree_and_the_main_checkout_give_the_same_path(scan):
    settings_store.save_worktree_folders([".trees"])
    lines = [
        *_done("t1", "Edit", f"{WORKTREE}\\web\\App.tsx", WORKTREE),
        *_done("t2", "Edit", f"{REPO}\\api\\main.py", WORKTREE),
        *_done("t3", "Edit", f"{REPO}\\.claude\\worktrees\\other\\api\\other.py", WORKTREE),
    ]
    assert _files(scan(lines, WORKTREE)) == ["api/main.py", "api/other.py", "web/App.tsx"]


def test_the_main_checkout_reads_a_worktree_file_as_its_own(scan):
    settings_store.save_worktree_folders([".trees"])
    lines = [*_done("t1", "Edit", f"{WORKTREE}\\a.py"), *_done("t2", "Edit", f"{REPO}\\a.py")]
    assert _files(scan(lines)) == ["a.py"]


def test_a_session_that_moved_into_a_subfolder_keeps_the_start_folder(scan):
    lines = [
        _line("user", [{"type": "text", "text": "go"}], REPO),
        *_done("t1", "Edit", f"{REPO}\\api\\a.py", f"{REPO}\\api"),
    ]
    assert _files(scan(lines)) == ["api/a.py"]


def test_files_outside_the_repo_are_not_recorded(scan):
    lines = [
        *_done("t1", "Edit", "C:\\mock\\elsewhere\\a.py"),
        *_done("t2", "Edit", f"{REPO}-old\\a.py"),
        *_done("t3", "Edit", f"{REPO}\\..\\b.py"),
    ]
    assert scan(lines)["edited_files"] == []


def test_a_memory_file_is_not_recorded_even_when_the_project_holds_claude_s_folder(isolated_db, scan):
    memory = paths.claude_dir() / "projects" / "mock" / "memory" / "handover.md"
    home = str(isolated_db)
    lines = [*_done("t1", "Write", str(memory), home), *_done("t2", "Write", f"{home}\\a.py", home)]
    assert _files(scan(lines, home)) == ["a.py"]


@pytest.mark.skipif(os.name != "nt", reason="a drive letter path is compared without case")
def test_a_windows_path_is_compared_without_case_and_listed_once(scan):
    lines = [
        *_done("t1", "Edit", f"{REPO.lower()}\\Web\\App.tsx"),
        *_done("t2", "Edit", f"{REPO}\\web\\app.tsx", second=4),
    ]
    assert scan(lines)["edited_files"] == [{"path": "Web/App.tsx", "last_edited_at": "2024-01-01T10:00:04+00:00"}]


def test_a_refresh_records_the_files_and_they_outlive_the_transcript(isolated_db, write_config, write_transcript):
    write_config(isolated_db / "claude.json", {})
    path = _transcript(isolated_db, REPO)
    write_transcript(path, _done("t1", "Edit", f"{REPO}\\a.py"))
    snapshot.refresh()
    assert _stored_paths() == ["a.py"]

    path.unlink()
    snapshot.refresh()

    assert _stored_paths() == ["a.py"]


def test_the_backup_records_the_files(isolated_db, write_transcript):
    write_transcript(_transcript(isolated_db, REPO), _done("t1", "Edit", f"{REPO}\\a.py"))
    history.upsert_history_transcripts(scanner.scan_transcripts({}))
    assert _stored_paths() == ["a.py"]


def test_deleting_a_project_removes_the_files_of_a_session_not_yet_backed_up(
    isolated_db, write_config, write_transcript
):
    write_config(isolated_db / "claude.json", {REPO: {}})
    write_transcript(_transcript(isolated_db, REPO), _done("t1", "Edit", f"{REPO}\\a.py"))
    snapshot.refresh()

    claude_transcripts.delete_project_transcripts(REPO)

    assert _stored_paths() == []
