"""`session_edited_files` in history.db: how it is made, filled, read and cleared."""

import os
import sqlite3

import pytest

from app.repositories.db import connection, history, paths, queries


def _row(session_id: str, *files: tuple[str, str | None]) -> dict:
    return {
        "session_id": session_id,
        "edited_files": [{"path": path, "last_edited_at": at} for path, at in files],
    }


def _stored() -> list[tuple]:
    with connection.connect_history() as conn:
        rows = conn.execute(
            "SELECT session_id, path, last_edited_at FROM session_edited_files ORDER BY session_id, path"
        )
        return [tuple(row) for row in rows]


T1 = "2024-01-01T10:00:00+00:00"
T2 = "2024-01-02T10:00:00+00:00"


def test_a_new_store_has_the_table_and_the_index(isolated_db):
    with connection.connect_history() as conn:
        names = {row["name"] for row in conn.execute("SELECT name FROM sqlite_master")}
    assert {"session_edited_files", "session_edited_files_by_path"} <= names


def test_an_existing_store_gains_the_table_and_keeps_its_rows(isolated_db):
    with connection.connect_history() as conn:
        conn.execute("DROP TABLE session_edited_files")
        conn.execute(
            "INSERT INTO notes (kind, text, created_at, updated_at) VALUES ('log', 'kept', ?, ?)", (T1, T1)
        )

    history.upsert_edited_files([_row("mock-s1", ("a.py", T1))])

    assert _stored() == [("mock-s1", "a.py", T1)]
    with connection.connect_history() as conn:
        assert conn.execute("SELECT text FROM notes").fetchone()["text"] == "kept"


def test_the_snapshot_database_has_no_table(isolated_db):
    with connection.connect() as conn:
        with pytest.raises(sqlite3.OperationalError):
            conn.execute("SELECT 1 FROM session_edited_files")


def test_the_same_file_twice_is_one_row_with_the_later_time(isolated_db):
    history.upsert_edited_files([_row("mock-s1", ("a.py", T2))])
    history.upsert_edited_files([_row("mock-s1", ("a.py", T1))])
    assert _stored() == [("mock-s1", "a.py", T2)]

    history.upsert_edited_files([_row("mock-s2", ("a.py", None))])
    history.upsert_edited_files([_row("mock-s2", ("a.py", T1))])
    history.upsert_edited_files([_row("mock-s2", ("a.py", None))])
    assert _stored()[1] == ("mock-s2", "a.py", T1)


def test_a_file_that_a_later_scan_no_longer_names_stays(isolated_db):
    history.upsert_edited_files([_row("mock-s1", ("a.py", T1))])
    history.upsert_edited_files([_row("mock-s1", ("b.py", T2))])
    history.upsert_edited_files([_row("mock-s1")])
    assert [path for _, path, _ in _stored()] == ["a.py", "b.py"]


@pytest.mark.skipif(os.name != "nt", reason="letter case is ignored on Windows only")
def test_two_spellings_of_a_file_keep_the_first_one(isolated_db):
    history.upsert_edited_files([_row("mock-s1", ("Web/App.tsx", T1))])
    history.upsert_edited_files([_row("mock-s1", ("web/app.tsx", T2)), _row("mock-s2", ("web/APP.tsx", T2))])
    assert _stored() == [("mock-s1", "Web/App.tsx", T2), ("mock-s2", "Web/App.tsx", T2)]


def test_shared_edits_gives_each_session_the_others_that_edited_its_files(isolated_db):
    history.upsert_edited_files(
        [_row("mock-s1", ("b.py", T1), ("a.py", T1)), _row("mock-s2", ("a.py", T2), ("c.py", T2))]
    )

    assert history.shared_edits(["mock-s1", "mock-none"]) == {"mock-s1": {"mock-s2": {"a.py": T2}}}
    assert history.shared_edits(["mock-s2"]) == {"mock-s2": {"mock-s1": {"a.py": T1}}}
    assert history.shared_edits([]) == {}


def test_deleting_a_session_deletes_its_files_only(isolated_db):
    history.upsert_edited_files([_row("mock-s1", ("a.py", T1)), _row("mock-s2", ("a.py", T1))])

    queries.delete_transcript_row("mock-s1")

    assert _stored() == [("mock-s2", "a.py", T1)]


def test_a_project_delete_that_fails_in_history_keeps_every_row_for_a_retry(isolated_db):
    folder = isolated_db / "projects" / paths.sanitize_project_path("/h/mock")
    for connect in (connection.connect, connection.connect_history):
        with connect() as conn:
            columns = [c for c in conn.execute("PRAGMA table_info(transcripts)") if c["notnull"] or c["pk"]]
            values = {c["name"]: 0 if c["type"] in ("INTEGER", "REAL") else "" for c in columns}
            values |= {"session_id": "mock-s1", "path": str(folder / "mock-s1.jsonl"), "cwd": "/h/mock"}
            conn.execute(
                f"INSERT INTO transcripts ({','.join(values)}) VALUES ({','.join('?' * len(values))})",
                list(values.values()),
            )
    history.upsert_edited_files([_row("mock-s1", ("a.py", T1))])
    with connection.connect_history() as conn:
        conn.execute(
            "CREATE TRIGGER mock_fail BEFORE DELETE ON session_edited_files BEGIN SELECT RAISE(ABORT, 'mock'); END"
        )

    def left() -> list[int]:
        counts = []
        for connect in (connection.connect, connection.connect_history):
            with connect() as conn:
                counts.append(conn.execute("SELECT COUNT(*) FROM transcripts").fetchone()[0])
        return [*counts, len(_stored())]

    with pytest.raises(sqlite3.IntegrityError):
        queries.delete_transcript_rows_by_project("/h/mock")
    assert left() == [1, 1, 1]

    with connection.connect_history() as conn:
        conn.execute("DROP TRIGGER mock_fail")
    queries.delete_transcript_rows_by_project("/h/mock")
    assert left() == [0, 0, 0]


def test_the_write_lock_is_held_when_the_stored_spellings_are_read(isolated_db):
    refused: list[bool] = []

    def try_to_write(statement: str) -> None:
        if not statement.startswith("SELECT session_id, path"):
            return
        other = sqlite3.connect(paths.history_db_path(), timeout=0)
        try:
            other.execute("BEGIN IMMEDIATE")
            refused.append(False)
        except sqlite3.OperationalError:
            refused.append(True)
        finally:
            other.close()

    with connection.connect_history() as conn:
        conn.set_trace_callback(try_to_write)
        history._upsert_edited_files(conn, [_row("mock-s1", ("a.py", T1))])
        conn.set_trace_callback(None)

    assert refused == [True]
