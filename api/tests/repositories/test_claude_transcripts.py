import json
from pathlib import Path

from app.repositories.db import connection, history, paths, snapshot
from app.repositories import claude_transcripts


def test_load_transcripts_maps_fields(isolated_db, write_config, write_transcript):
    tmp_path = isolated_db
    write_config(tmp_path / "claude.json", {})
    folder = paths.sanitize_project_path("/home/x/proj")
    write_transcript(
        tmp_path / "projects" / folder / "s1.jsonl",
        [
            {
                "type": "user",
                "timestamp": "2024-01-01T10:00:00Z",
                "cwd": "/home/x/proj",
                "version": "1.0.0",
                "gitBranch": "main",
                "sessionId": "s1",
                "message": {"content": "What's causing the login bug?"},
            },
            {
                "type": "assistant",
                "timestamp": "2024-01-01T10:05:00Z",
                "message": {
                    "id": "m1",
                    "model": "claude-sonnet-5",
                    "usage": {"input_tokens": 2, "cache_read_input_tokens": 300, "cache_creation_input_tokens": 40},
                },
            },
        ],
    )
    snapshot.refresh()

    transcripts = claude_transcripts.load_transcripts()
    assert len(transcripts) == 1
    t = transcripts[0]
    assert t.session_id == "s1"
    assert t.cwd == "/home/x/proj"
    assert t.version == "1.0.0"
    assert t.git_branch == "main"
    assert t.message_count == 2
    assert t.project == "proj"
    assert t.title == ""
    assert t.last_message == ""
    assert t.first_prompt == "What's causing the login bug?"
    assert t.context == 342
    assert t.cost_source == "estimated"
    assert t.unpriced_models == []
    assert t.cost_state_flagged is False


def test_delete_project_transcripts_removes_files_and_rows(
    isolated_db, write_config, write_transcript
):
    tmp_path = isolated_db
    write_config(tmp_path / "claude.json", {})
    folder = paths.sanitize_project_path("/home/x/proj")
    transcript_path = tmp_path / "projects" / folder / "s1.jsonl"
    write_transcript(
        transcript_path,
        [{"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": "/home/x/proj"}],
    )
    snapshot.refresh()

    removed_dirs = claude_transcripts.delete_project_transcripts("/home/x/proj")
    assert removed_dirs == 1
    assert not transcript_path.parent.exists()
    assert claude_transcripts.load_transcripts() == []


def test_delete_project_transcripts_no_match_is_a_noop(isolated_db, write_config):
    write_config(isolated_db / "claude.json", {})
    snapshot.refresh()
    assert claude_transcripts.delete_project_transcripts("/nonexistent") == 0


def test_delete_project_transcripts_ignores_drifted_cwd(
    isolated_db, write_config, write_transcript
):
    """A session that `cd`'d partway through leaves `cwd` pointing below the project root -
    deleting the project must still remove it, matched by its on-disk folder."""
    tmp_path = isolated_db
    write_config(tmp_path / "claude.json", {})
    folder = paths.sanitize_project_path("/home/x/proj")
    transcript_path = tmp_path / "projects" / folder / "s1.jsonl"
    write_transcript(
        transcript_path,
        [{"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": "/home/x/proj/subdir"}],
    )
    snapshot.refresh()

    removed_dirs = claude_transcripts.delete_project_transcripts("/home/x/proj")
    assert removed_dirs == 1
    assert not transcript_path.parent.exists()
    assert claude_transcripts.load_transcripts() == []


def test_delete_transcript_removes_file_and_row(isolated_db, write_config, write_transcript):
    tmp_path = isolated_db
    write_config(tmp_path / "claude.json", {})
    folder = paths.sanitize_project_path("/home/x/proj")
    transcript_path = tmp_path / "projects" / folder / "s1.jsonl"
    write_transcript(
        transcript_path,
        [{"type": "user", "timestamp": "2024-01-01T10:00:00Z", "sessionId": "s1"}],
    )
    snapshot.refresh()

    assert claude_transcripts.delete_transcript("s1") is True
    assert not transcript_path.exists()
    assert claude_transcripts.load_transcripts() == []


def test_delete_transcript_returns_false_when_not_found(isolated_db, write_config):
    write_config(isolated_db / "claude.json", {})
    snapshot.refresh()
    assert claude_transcripts.delete_transcript("nonexistent") is False


def test_delete_transcript_purges_history_only_session(isolated_db, write_config, tmp_path):
    """A session already pruned from disk (known only from history.db) has no file left to
    unlink - the delete still succeeds and purges the history.db row."""
    write_config(isolated_db / "claude.json", {})
    snapshot.refresh()
    pruned_path = tmp_path / "gone" / "history-only.jsonl"  # never actually written to disk
    history.upsert_history_transcripts(
        [
            {
                "session_id": "history-only",
                "path": pruned_path,
                "cwd": "/home/x/gone",
                "version": "1.0.0",
                "git_branch": "main",
                "started_at": None,
                "updated_at": None,
                "message_count": 1,
                "cost": 0.0,
                "cost_source": "estimated",
                "unpriced_models": [],
                "cost_state_flagged": False,
                "context": None,
                "project": "gone",
                "title": "",
                "last_message": "",
                "first_prompt": "",
            }
        ]
    )

    assert claude_transcripts.delete_transcript("history-only") is True
    assert claude_transcripts.load_transcripts() == []
    assert history.fetch_history_transcripts() == []


def test_delete_project_transcripts_purges_history_only_sessions(isolated_db, write_config):
    """A project whose only remaining record is in history.db (already pruned from disk and
    absent from ledger.db) still has its history.db rows removed by project delete."""
    write_config(isolated_db / "claude.json", {})
    snapshot.refresh()
    folder = paths.sanitize_project_path("/home/x/proj")
    history.upsert_history_transcripts(
        [
            {
                "session_id": "history-only",
                "path": Path(f"/whatever/{folder}/history-only.jsonl"),
                "cwd": "/home/x/proj",
                "version": "1.0.0",
                "git_branch": "main",
                "started_at": None,
                "updated_at": None,
                "message_count": 1,
                "cost": 0.0,
                "cost_source": "estimated",
                "unpriced_models": [],
                "cost_state_flagged": False,
                "context": None,
                "project": "proj",
                "title": "",
                "last_message": "",
                "first_prompt": "",
            }
        ]
    )

    removed_dirs = claude_transcripts.delete_project_transcripts("/home/x/proj")
    assert removed_dirs == 0  # nothing on disk to rmtree for a history-only session
    assert history.fetch_history_transcripts() == []


def _scan_and_load(isolated_db, write_config, write_transcript, started_in: str, cwds: list[str]):
    write_config(isolated_db / "claude.json", {})
    lines = [
        {"type": "user", "timestamp": f"2024-01-01T10:0{i}:00Z", "cwd": cwd, "sessionId": "s1"}
        for i, cwd in enumerate(cwds)
    ]
    write_transcript(isolated_db / "projects" / paths.sanitize_project_path(started_in) / "s1.jsonl", lines)
    snapshot.refresh()
    (transcript,) = claude_transcripts.load_transcripts()
    return transcript


def test_worktree_session_belongs_to_its_repo_folder(isolated_db, write_config, write_transcript):
    worktree = "/home/x/the-ledger/.claude/worktrees/add-wiki-docs"
    t = _scan_and_load(isolated_db, write_config, write_transcript, worktree, [worktree])
    assert t.worktree == "add-wiki-docs"
    assert t.project == "the-ledger"
    assert t.project_folder == paths.sanitize_project_path("/home/x/the-ledger")


def test_worktree_session_that_left_the_worktree_keeps_its_repo_folder(
    isolated_db, write_config, write_transcript
):
    worktree = "/home/x/the-ledger/.claude/worktrees/add-wiki-docs"
    t = _scan_and_load(isolated_db, write_config, write_transcript, worktree, [worktree, "/home/x/elsewhere"])
    assert t.project_folder == paths.sanitize_project_path("/home/x/the-ledger")


def test_plain_session_belongs_to_its_own_folder(isolated_db, write_config, write_transcript):
    t = _scan_and_load(isolated_db, write_config, write_transcript, "/home/x/proj", ["/home/x/proj"])
    assert t.worktree == ""
    assert t.project_folder == paths.sanitize_project_path("/home/x/proj")


def _write_links(*pairs):
    lines = [json.dumps({"child": c, "parent": p, "at": "2024-01-01T10:00:00Z", "source": "hook"}) for c, p in pairs]
    paths.session_links_path().write_text("\n".join(lines) + "\n", encoding="utf-8")


def _two_linked_sessions(isolated_db, write_config, write_transcript):
    write_config(isolated_db / "claude.json", {})
    folder = isolated_db / "projects" / paths.sanitize_project_path("/home/x/proj")
    for session_id in ("mock-parent", "mock-child"):
        write_transcript(
            folder / f"{session_id}.jsonl",
            [{"type": "user", "timestamp": "2024-01-01T10:00:00Z", "sessionId": session_id}],
        )
    agent_file = folder / "mock-parent" / "subagents" / "agent-mock-agent-a.jsonl"
    agent_file.parent.mkdir(parents=True)
    agent_file.write_text(
        json.dumps({"type": "assistant", "timestamp": "2024-01-01T10:05:00Z",
                    "message": {"id": "m1", "model": "claude-sonnet-5", "usage": {"output_tokens": 5}}}) + "\n",
        encoding="utf-8",
    )
    _write_links(("mock-child", "mock-parent"))
    snapshot.refresh()
    return folder


def test_delete_transcript_removes_the_session_folder_and_subagent_rows_in_both_stores(
    isolated_db, write_config, write_transcript
):
    folder = _two_linked_sessions(isolated_db, write_config, write_transcript)
    history.upsert_history_transcripts(
        [{**row, "path": Path(row["path"]), "started_at": None, "updated_at": None,
          "unpriced_models": [], "cost_state_flagged": False, "subagents": []}
         for row in map(dict, history.fetch_history_transcripts())]
    )
    with connection.connect_history() as conn:
        conn.execute(
            "INSERT INTO subagents (session_id, agent_id) VALUES ('mock-parent', 'mock-agent-a')"
        )

    assert claude_transcripts.delete_transcript("mock-parent") is True

    assert not (folder / "mock-parent").exists()
    assert claude_transcripts.load_subagents() == []
    with connection.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM subagents").fetchone()[0] == 0
    assert history.fetch_history_subagents() == []


def test_a_child_of_a_deleted_session_lists_as_an_orphan_in_a_top_level_row(
    isolated_db, write_config, write_transcript
):
    _two_linked_sessions(isolated_db, write_config, write_transcript)

    claude_transcripts.delete_transcript("mock-parent")

    from app.services import transcript_service

    result = transcript_service.list_transcripts("", [], [], [], [], "updated_at", False, 50, 0)
    assert [t.session_id for t in result.page.items] == ["mock-child"]
    assert result.page.total == 1
    assert result.lineage.parent_id("mock-child") is None
