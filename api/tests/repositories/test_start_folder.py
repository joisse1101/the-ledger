"""`transcripts.start_folder`: found by the scanner, kept by the store after the transcript is pruned.

Mock folders live under tmp_path; transcripts are filed under the sanitized start folder as Claude
Code does.
"""

import sqlite3
from pathlib import Path

import pytest

from app.repositories.db import connection, history, paths, scanner, snapshot
from test_worktree_schema import LEGACY_HISTORY_TABLE


@pytest.fixture
def write_session(isolated_db, write_transcript):
    def _write(start: Path, *cwds: Path, session_id: str = "mock-session") -> Path:
        """A transcript filed under `start` whose lines visit `cwds` in order; returns its path."""
        path = isolated_db / "projects" / paths.sanitize_project_path(str(start)) / f"{session_id}.jsonl"
        write_transcript(path, [
            {"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": str(cwd), "sessionId": session_id}
            for cwd in cwds
        ])
        return path

    return _write


def _stored_folders() -> dict[str, str]:
    return {row["session_id"]: row["start_folder"] for row in history.fetch_history_transcripts()}


def test_scan_keeps_the_start_folder_when_the_session_cds_out_of_it(tmp_path, write_session):
    start = tmp_path / "work" / "start"
    write_session(start, start, tmp_path / "elsewhere")

    [row] = scanner.scan_transcripts({})

    assert row["start_folder"] == str(start)


def test_scan_finds_the_start_folder_when_the_first_cwd_is_another(tmp_path, write_session):
    start = tmp_path / "work" / "start"
    write_session(start, tmp_path / "earlier", start / "sub", tmp_path / "elsewhere")

    [row] = scanner.scan_transcripts({})

    assert row["start_folder"] == str(start)


def test_older_history_db_gains_the_column_and_a_scan_fills_it(tmp_path, write_session):
    start = tmp_path / "work" / "start"
    write_session(start, start, tmp_path / "elsewhere", session_id="old")
    legacy = sqlite3.connect(paths.history_db_path())
    legacy.execute(LEGACY_HISTORY_TABLE)
    legacy.execute(
        "INSERT INTO transcripts (session_id, path, cwd, version, git_branch, message_count, cost, project)"
        " VALUES ('old', '/gone/old.jsonl', '/gone', '1', 'main', 1, 0.0, 'gone')"
    )
    legacy.commit()
    legacy.close()
    assert _stored_folders() == {"old": ""}

    history.upsert_history_transcripts(scanner.scan_transcripts({}))

    assert _stored_folders() == {"old": str(start)}


def test_pruned_session_keeps_its_stored_start_folder(tmp_path, write_config, write_session, isolated_db):
    write_config(isolated_db / "claude.json", {})
    start = tmp_path / "work" / "start"
    path = write_session(start, start, tmp_path / "elsewhere")
    history.upsert_history_transcripts(scanner.scan_transcripts({}))

    path.unlink()
    snapshot.refresh()

    assert _stored_folders() == {"mock-session": str(start)}


def test_scan_that_finds_no_start_folder_keeps_the_stored_one(tmp_path, write_session):
    start = tmp_path / "work" / "start"
    path = write_session(start, start)
    history.upsert_history_transcripts(scanner.scan_transcripts({}))

    write_session(start, tmp_path / "elsewhere")
    [rescanned] = scanner.scan_transcripts({})
    history.upsert_history_transcripts([rescanned])

    assert path.is_file() and rescanned["start_folder"] == ""
    assert _stored_folders() == {"mock-session": str(start)}


def test_adding_the_column_does_not_hide_another_database_error(isolated_db):
    class LockedOnStartFolder(sqlite3.Connection):
        def execute(self, sql, *args):
            if "ADD COLUMN start_folder" in sql:
                raise sqlite3.OperationalError("database is locked")
            return super().execute(sql, *args)

    conn = sqlite3.connect(isolated_db / "locked.db", factory=LockedOnStartFolder)
    try:
        with pytest.raises(sqlite3.OperationalError, match="locked"):
            connection.ensure_history_schema(conn)
    finally:
        conn.close()
