"""The scan attributes a Claude Code worktree session to the repo the worktree was split from."""

from pathlib import Path

from app.repositories import settings_store
from app.repositories.db import paths, scanner

REPO = "/home/x/the-ledger"
WORKTREE = f"{REPO}/.claude/worktrees/add-wiki-docs"
TREES_WORKTREE = f"{REPO}/.trees/fix-nav"


def _scan_one(isolated_db, write_config, write_transcript, cwds: list[str], folder_cwd: str):
    write_config(isolated_db / "claude.json", {})
    lines = [
        {"type": "user", "timestamp": f"2024-01-01T10:0{i}:00Z", "cwd": cwd, "sessionId": "s1"}
        for i, cwd in enumerate(cwds)
    ]
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path(folder_cwd) / "s1.jsonl", lines)
    (row,) = scanner.scan_transcripts({})
    return row


def test_worktree_session_belongs_to_the_repo(isolated_db, write_config, write_transcript):
    row = _scan_one(isolated_db, write_config, write_transcript, [WORKTREE], WORKTREE)
    assert row["worktree"] == "add-wiki-docs"
    assert row["project"] == "the-ledger"


def test_cd_into_a_subfolder_keeps_the_worktree(isolated_db, write_config, write_transcript):
    row = _scan_one(isolated_db, write_config, write_transcript, [WORKTREE, f"{WORKTREE}/api"], WORKTREE)
    assert row["worktree"] == "add-wiki-docs"
    assert row["project"] == "the-ledger"
    assert row["cwd"] == f"{WORKTREE}/api"


def test_cd_out_of_the_worktree_keeps_the_worktree(isolated_db, write_config, write_transcript):
    row = _scan_one(isolated_db, write_config, write_transcript, [WORKTREE, "/home/x/elsewhere"], WORKTREE)
    assert row["worktree"] == "add-wiki-docs"
    assert row["project"] == "the-ledger"


def test_ordinary_session_has_no_worktree(isolated_db, write_config, write_transcript):
    row = _scan_one(isolated_db, write_config, write_transcript, [REPO], REPO)
    assert row["worktree"] == ""
    assert row["project"] == "the-ledger"


def test_session_in_a_configured_folder_belongs_to_the_repo(isolated_db, write_config, write_transcript):
    settings_store.save_worktree_folders([".trees"])
    row = _scan_one(isolated_db, write_config, write_transcript, [TREES_WORKTREE], TREES_WORKTREE)
    assert row["worktree"] == "fix-nav"
    assert row["project"] == "the-ledger"


def test_session_in_an_unlisted_folder_is_its_own_project(isolated_db, write_config, write_transcript):
    row = _scan_one(isolated_db, write_config, write_transcript, [TREES_WORKTREE], TREES_WORKTREE)
    assert row["worktree"] == ""
    assert row["project"] == "fix-nav"


def test_worktree_directories_are_not_listed_as_projects(isolated_db, write_config):
    write_config(isolated_db / "claude.json", {REPO: {}, WORKTREE: {}, f"{WORKTREE}/api": {}})
    assert [p["path"] for p in scanner.scan_projects()] == [REPO]


def test_configured_worktree_folder_is_not_listed_as_projects(isolated_db, write_config):
    settings_store.save_worktree_folders([".trees"])
    write_config(isolated_db / "claude.json", {REPO: {}, TREES_WORKTREE: {}})
    assert [p["path"] for p in scanner.scan_projects()] == [REPO]


SCRATCH_REPO = "C:/repos/eval"
SCRATCH_RUN = f"{SCRATCH_REPO}/.scratch/orders-api"


def test_scratch_session_belongs_to_the_repo(isolated_db, write_config, write_transcript):
    row = _scan_one(isolated_db, write_config, write_transcript, [SCRATCH_RUN], SCRATCH_RUN)
    assert (row["project"], row["scratch"], row["worktree"]) == ("eval", "orders-api", "")


def test_worktree_session_has_no_scratch(isolated_db, write_config, write_transcript):
    row = _scan_one(isolated_db, write_config, write_transcript, [WORKTREE], WORKTREE)
    assert (row["project"], row["worktree"], row["scratch"]) == ("the-ledger", "add-wiki-docs", "")


def test_scratch_session_in_a_folder_missing_from_disk_is_still_placed(
    isolated_db, write_config, write_transcript
):
    assert not Path(SCRATCH_RUN).exists()
    row = _scan_one(isolated_db, write_config, write_transcript, [SCRATCH_RUN, f"{SCRATCH_RUN}/sub"], SCRATCH_RUN)
    assert (row["project"], row["scratch"]) == ("eval", "orders-api")


def test_scratch_session_is_its_own_project_once_the_folder_is_unlisted(
    isolated_db, write_config, write_transcript
):
    settings_store.save_scratch_folders([])
    row = _scan_one(isolated_db, write_config, write_transcript, [SCRATCH_RUN], SCRATCH_RUN)
    assert (row["project"], row["scratch"]) == ("orders-api", "")


def test_scratch_directories_are_not_listed_as_projects(isolated_db, write_config):
    write_config(isolated_db / "claude.json", {SCRATCH_REPO: {}, SCRATCH_RUN: {}, f"{SCRATCH_RUN}/sub": {}})
    assert [p["path"] for p in scanner.scan_projects()] == [SCRATCH_REPO]


def test_the_summarisers_headless_folder_is_not_scanned(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    monkeypatch.setenv("LEDGER_DATA_DIR", str(isolated_db / "data"))
    headless_cwd = str(isolated_db / "data" / ".ledger" / "summariser")
    own = [{"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": "/home/x/proj", "sessionId": "own"}]
    run = [{"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": headless_cwd, "sessionId": "run"}]
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path("/home/x/proj") / "own.jsonl", own)
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path(headless_cwd) / "run.jsonl", run)

    assert [row["session_id"] for row in scanner.scan_transcripts({})] == ["own"]
