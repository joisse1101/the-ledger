import os
from datetime import datetime, timezone

from app.domain.context import tail
from app.repositories.db import paths


def _touch(path, when):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{}\n", encoding="utf-8")
    os.utime(path, (when, when))


def test_newest_time_counts_the_subagents_transcripts(isolated_db, monkeypatch):
    root = paths.projects_dir() / paths.sanitize_project_path("/x/proj")
    _touch(root / "s1.jsonl", 1_700_000_000)
    _touch(root / "s1" / "subagents" / "agent-a.jsonl", 1_700_000_500)
    _touch(root / "s1" / "subagents" / "agent-b.jsonl", 1_700_000_100)
    assert tail.transcript_activity_time("s1", "/x/proj") == datetime.fromtimestamp(1_700_000_500, tz=timezone.utc)


def test_main_transcript_alone(isolated_db):
    root = paths.projects_dir() / paths.sanitize_project_path("/x/proj")
    _touch(root / "s1.jsonl", 1_700_000_000)
    assert tail.transcript_activity_time("s1", "/x/proj") == datetime.fromtimestamp(1_700_000_000, tz=timezone.utc)


def test_no_transcript_is_none(isolated_db):
    assert tail.transcript_activity_time("missing", "/x/proj") is None
