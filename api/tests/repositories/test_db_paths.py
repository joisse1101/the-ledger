"""The snapshot and history stores stay in api/, whatever package the path helpers live in."""

from app.repositories.db import paths


def test_stores_live_under_api():
    api_dir = paths.db_path().parents[1]
    assert (api_dir / "app" / "repositories" / "db" / "paths.py").is_file()
    assert paths.db_path() == api_dir / ".ledger" / "ledger.db"
    assert paths.history_db_path() == api_dir / ".history" / "history.db"


def test_project_folder_of_a_scratch_session_falls_back_to_cwd(isolated_db):
    from pathlib import Path

    transcript = Path("/projects/some-unrelated-folder/s.jsonl")
    cwd = "C:/repos/my-eval/.scratch/smoke/cases"
    assert paths.project_folder(transcript, cwd, "", "smoke") == paths.sanitize_project_path("C:/repos/my-eval")


def test_project_folder_without_worktree_or_scratch_is_the_transcripts_folder(isolated_db):
    from pathlib import Path

    assert paths.project_folder(Path("/projects/abc/s.jsonl"), "C:/x", "") == "abc"
