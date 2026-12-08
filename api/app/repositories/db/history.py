"""The durable history store (`history.db`): transcript rows that outlive the snapshot."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any, Optional

from app.core.worktrees import parse_placement
from app.repositories import settings_store
from app.repositories.db import connection, paths


def serialize_transcript_row(row: dict[str, Any]) -> dict[str, Any]:
    """A `scan_transcripts()`-shaped row (Path/datetime fields) -> one ready for SQLite binding."""
    return {
        **row,
        "path": str(row["path"]),
        "started_at": row["started_at"].isoformat() if row["started_at"] else None,
        "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
        "unpriced_models": json.dumps(row["unpriced_models"]),
        "model": row.get("model", ""),
        "used_openspec": int(row.get("used_openspec", False)),
        "worktree": row.get("worktree", ""),
        "scratch": row.get("scratch", ""),
    }


_TRANSCRIPT_UPSERT_SQL = """
    INSERT INTO transcripts (
        session_id, path, cwd, version, git_branch, started_at,
        updated_at, message_count, cost, cost_source, unpriced_models, cost_state_flagged, model,
        used_openspec, context, project, worktree, scratch, title, last_message, first_prompt
    ) VALUES (
        :session_id, :path, :cwd, :version, :git_branch, :started_at,
        :updated_at, :message_count, :cost, :cost_source, :unpriced_models, :cost_state_flagged,
        :model, :used_openspec, :context, :project, :worktree, :scratch, :title, :last_message, :first_prompt
    )
    ON CONFLICT(session_id) DO UPDATE SET
        path = excluded.path,
        cwd = excluded.cwd,
        version = excluded.version,
        git_branch = excluded.git_branch,
        started_at = excluded.started_at,
        updated_at = excluded.updated_at,
        message_count = excluded.message_count,
        cost = excluded.cost,
        cost_source = excluded.cost_source,
        unpriced_models = excluded.unpriced_models,
        cost_state_flagged = excluded.cost_state_flagged,
        model = excluded.model,
        used_openspec = excluded.used_openspec,
        context = excluded.context,
        project = excluded.project,
        worktree = excluded.worktree,
        scratch = excluded.scratch,
        title = excluded.title,
        last_message = excluded.last_message,
        first_prompt = excluded.first_prompt
"""


def upsert_history_transcripts(rows: list[dict[str, Any]]) -> None:
    """Insert or update `history.db` transcript rows, keyed by `session_id`.

    `rows` is `scan_transcripts()`-shaped (Path/datetime fields, one dict per transcript).
    A row whose `session_id` already exists is overwritten in place rather than duplicated,
    so re-running a backup against a still-growing session never creates a second row for it.
    """
    if not rows:
        return
    with connection.connect_history() as conn:
        conn.executemany(_TRANSCRIPT_UPSERT_SQL, [serialize_transcript_row(r) for r in rows])


def correct_placement_rows() -> None:
    """Reconcile every row's worktree, scratch and project with the configured folders, both ways.

    - A row filed under a listed worktree or scratch folder (its transcript's folder name, fixed from
      where the session started) keeps its worktree or scratch run, even if a later `cd` moved its
      `cwd` away.
    - Otherwise a row whose stored `cwd` is in a worktree or scratch run gains that run and its repo's
      project, which corrects rows recorded before the folder was listed.
    - Otherwise a row that still has a worktree or scratch run, whose folder is no longer listed, loses
      it and takes the run's name as its project, as it had before.

    One pass over both lists, so the result does not depend on the order they were saved in. Works
    from stored columns only, so rows whose transcript was pruned from disk follow too. Idempotent: a
    second pass with the same folders changes nothing.
    """
    worktree_folders = settings_store.load_worktree_folders()
    scratch_folders = settings_store.load_scratch_folders()
    with connection.connect_history() as conn:
        rows = conn.execute("SELECT session_id, path, cwd, worktree, scratch FROM transcripts").fetchall()
        for row in rows:
            worktree, scratch = row["worktree"], row["scratch"]
            folder = Path(row["path"]).parent.name
            if worktree and paths.repo_folder_of_worktree(folder, worktree, worktree_folders) is not None:
                continue
            if scratch and paths.repo_folder_of_scratch(folder, scratch, scratch_folders) is not None:
                continue
            match = parse_placement(row["cwd"], worktree_folders, scratch_folders)
            if match is not None:
                is_scratch = match.kind == "scratch"
                update = ("" if is_scratch else match.name, match.name if is_scratch else "")
                if update == (worktree, scratch):
                    continue
                update = (*update, Path(match.repo_root).name)
            elif worktree or scratch:
                update = ("", "", worktree or scratch)
            else:
                continue
            conn.execute(
                "UPDATE transcripts SET worktree = ?, scratch = ?, project = ? WHERE session_id = ?",
                (*update, row["session_id"]),
            )


def fetch_history_transcripts(session_ids: Optional[list[str]] = None) -> list[sqlite3.Row]:
    """Every transcript row ever backed up to `history.db` (or only those of `session_ids`),
    including ones since pruned from disk."""
    where, params = connection.session_id_filter(session_ids)
    with connection.connect_history() as conn:
        return conn.execute(f"SELECT * FROM transcripts{where}", params).fetchall()
