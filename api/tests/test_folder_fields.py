"""`folder` and `folder_exists` on the sessions list, the session recap, the Timeline cards and the
handover follow-up.

`folder` is where the session was started, not the last `cwd` a `cd` left behind. Mock folders live
under tmp_path; transcripts are filed under the sanitized start folder as Claude Code does.
"""

from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.repositories.db import paths, snapshot
from app.services import follow_up_service, session_log_service
from test_api_data import _client


def _stamp():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _session(root, write_transcript, session_id, start: Path, *cwds: Path):
    """A transcript filed under `start`, whose lines visit `cwds` in order (the last one is the final cwd)."""
    visited = cwds or (start,)
    lines = [
        {"type": "user", "timestamp": _stamp(), "cwd": str(cwd), "sessionId": session_id,
         "message": {"content": "hello"}}
        for cwd in visited
    ]
    write_transcript(root / "projects" / paths.sanitize_project_path(str(start)) / f"{session_id}.jsonl", lines)


@pytest.fixture
def world(isolated_db, write_config, write_transcript, tmp_path):
    write_config(isolated_db / "claude.json", {})
    plain = tmp_path / "work" / "plain"
    plain.mkdir(parents=True)
    gone = tmp_path / "work" / "gone"  # never created: the folder was deleted after the session
    sub = tmp_path / "work" / "mono"
    (sub / "api").mkdir(parents=True)
    worktree = tmp_path / "work" / "repo" / ".claude" / "worktrees" / "fix"
    (worktree / "api").mkdir(parents=True)
    _session(isolated_db, write_transcript, "mock-plain", plain)
    _session(isolated_db, write_transcript, "mock-gone", gone)
    _session(isolated_db, write_transcript, "mock-cd", sub, sub, sub / "api")
    _session(isolated_db, write_transcript, "mock-wt", worktree, worktree, worktree / "api")
    _session(isolated_db, write_transcript, "mock-out", plain, plain, tmp_path / "elsewhere")
    snapshot.refresh()
    return {"plain": plain, "gone": gone, "sub": sub, "worktree": worktree}


def _items(world):
    body = _client().get("/api/transcripts").json()
    return {item["session_id"]: item for item in body["items"]}


def test_a_plain_folder_is_reported_and_exists(world):
    item = _items(world)["mock-plain"]
    assert item["folder"] == str(world["plain"])
    assert item["folder_exists"] is True


def test_a_deleted_folder_is_reported_but_does_not_exist(world):
    item = _items(world)["mock-gone"]
    assert item["folder"] == str(world["gone"])
    assert item["folder_exists"] is False


def test_a_session_that_cds_into_a_subfolder_reports_the_start_folder(world):
    item = _items(world)["mock-cd"]
    assert item["folder"] == str(world["sub"])
    assert item["folder_exists"] is True


def test_a_worktree_session_reports_the_worktree_folder(world):
    item = _items(world)["mock-wt"]
    assert item["worktree"] == "fix"
    assert item["folder"] == str(world["worktree"])
    assert item["folder_exists"] is True


def test_a_session_that_cds_out_of_its_start_folder_reports_the_start_folder(world):
    item = _items(world)["mock-out"]
    assert item["folder"] == str(world["plain"])
    assert item["folder_exists"] is True


def test_the_timeline_cards_carry_the_same_fields(world):
    cards = {c["session_id"]: c for c in _client().get("/api/timeline").json()["cards"]}
    assert (cards["mock-plain"]["folder"], cards["mock-plain"]["folder_exists"]) == (str(world["plain"]), True)
    assert cards["mock-gone"]["folder_exists"] is False
    assert cards["mock-cd"]["folder"] == str(world["sub"])
    assert cards["mock-wt"]["folder"] == str(world["worktree"])
    assert (cards["mock-out"]["folder"], cards["mock-out"]["folder_exists"]) == (str(world["plain"]), True)


@pytest.mark.parametrize(("session_id", "start"), [("mock-cd", "sub"), ("mock-out", "plain")])
def test_the_session_recap_carries_the_same_fields(world, session_id, start):
    recap = _client().get(f"/api/sessions/{session_id}").json()["recap"]
    assert recap["folder"] == str(world[start])
    assert recap["folder_exists"] is True


@pytest.mark.parametrize(("session_id", "start"), [("mock-cd", "sub"), ("mock-out", "plain")])
def test_a_follow_up_reports_the_start_folder_of_its_continuing_session(world, session_id, start):
    handover = session_log_service.save_handover("mock-plain", "## Goal\nx", "handover-mock.md", message_count=1)
    follow_up_id = follow_up_service.create_for_handover("mock-plain", handover)["id"]

    current = follow_up_service.link(follow_up_id, session_id)["follow_up"]["current_session"]

    assert current["session_id"] == session_id
    assert (current["folder"], current["folder_exists"]) == (str(world[start]), True)


def test_a_handover_resume_prompt_points_at_the_memory_folder_the_handover_was_saved_in(world, tmp_path):
    handover = session_log_service.save_handover("mock-out", "## Goal\nx", "handover-mock.md", message_count=2)  # both lines, so no pickup
    follow_up_id = follow_up_service.create_for_handover("mock-out", handover)["id"]

    listed = follow_up_service.get_follow_up(follow_up_id)

    saved_in = paths.sanitize_project_path(str(tmp_path / "elsewhere"))
    # The session started elsewhere than where the file was saved, so the name alone would not find it.
    assert str(paths.projects_dir() / saved_in / "memory" / "handover-mock.md") in listed["handover"]["resume_prompt"]


def test_started_in_folder_of_an_empty_cwd_is_empty(tmp_path):
    assert paths.started_in_folder(tmp_path / "projects" / "x" / "s.jsonl", "") == ""
