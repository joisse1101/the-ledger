import json
from datetime import datetime, timezone

from app.repositories import claude_sessions


def _write_session_file(path, **overrides):
    data = {
        "pid": 1234,
        "sessionId": "sess-1",
        "cwd": "/home/x/proj",
        "name": "my-session",
        "status": "running",
        "kind": "cli",
        "entrypoint": "cli",
        "version": "1.0.0",
        "startedAt": 1_700_000_000_000,
        "updatedAt": 1_700_000_100_000,
        "statusUpdatedAt": 1_700_000_100_000,
    }
    data.update(overrides)
    path.write_text(json.dumps(data), encoding="utf-8")


def test_parse_session_file_valid(tmp_path):
    path = tmp_path / "1234.json"
    _write_session_file(path)
    session = claude_sessions._parse_session_file(path)
    assert session is not None
    assert session.pid == 1234
    assert session.session_id == "sess-1"
    assert session.project == "proj"  # derived from cwd before transcript lookup


def test_parse_session_file_missing_required_fields(tmp_path):
    path = tmp_path / "bad.json"
    path.write_text(json.dumps({"cwd": "/x"}), encoding="utf-8")
    assert claude_sessions._parse_session_file(path) is None


def test_parse_session_file_malformed_json(tmp_path):
    path = tmp_path / "bad.json"
    path.write_text("not json", encoding="utf-8")
    assert claude_sessions._parse_session_file(path) is None


def test_load_sessions_empty_directory_returns_empty(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    assert claude_sessions.load_sessions(tmp_path / "does-not-exist") == []


def test_load_sessions_sorted_newest_first(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", sessionId="older", updatedAt=1_700_000_000_000)
    _write_session_file(tmp_path / "2.json", sessionId="newer", updatedAt=1_700_000_500_000)

    sessions = claude_sessions.load_sessions(tmp_path)
    assert [s.session_id for s in sessions] == ["newer", "older"]


def test_load_sessions_resolves_project_from_transcripts(tmp_path, monkeypatch):
    class FakeTranscript:
        def __init__(self, session_id, project):
            self.session_id = session_id
            self.project = project
            self.title = "What we did"
            self.last_message = "All done."
            self.first_prompt = "Can you help me?"
            self.started_at = None

    requested = []

    def load_transcripts(session_ids):
        requested.append(session_ids)
        return [FakeTranscript("sess-1", "real-project-name")]

    monkeypatch.setattr(claude_sessions, "load_transcripts", load_transcripts)
    _write_session_file(tmp_path / "1.json", sessionId="sess-1", cwd="/some/other/path")

    sessions = claude_sessions.load_sessions(tmp_path)
    assert requested == [["sess-1"]]  # only the live sessions, never the whole table
    assert sessions[0].project == "real-project-name"
    assert sessions[0].title == "What we did"
    assert sessions[0].last_message == "All done."
    assert sessions[0].first_prompt == "Can you help me?"


def _transcript(session_id, started_at):
    class FakeTranscript:
        project = ""
        title = ""
        last_message = ""
        first_prompt = ""

    transcript = FakeTranscript()
    transcript.session_id = session_id
    transcript.started_at = started_at
    return transcript


def test_load_sessions_takes_the_start_from_the_transcript(tmp_path, monkeypatch):
    started = datetime(2023, 11, 14, 21, 0, tzinfo=timezone.utc)
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [_transcript("sess-1", started)])
    _write_session_file(tmp_path / "1.json", sessionId="sess-1", startedAt=1_700_003_000_000)

    assert claude_sessions.load_sessions(tmp_path)[0].started_at == started


def test_load_sessions_keeps_the_registry_start_without_a_transcript_start(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [_transcript("sess-1", None)])
    _write_session_file(tmp_path / "1.json", sessionId="sess-1")
    _write_session_file(tmp_path / "2.json", sessionId="sess-2")

    started = {s.session_id: s.started_at for s in claude_sessions.load_sessions(tmp_path)}
    registry_start = datetime.fromtimestamp(1_700_000_000)
    assert started == {"sess-1": registry_start, "sess-2": registry_start}


def test_load_sessions_no_transcript_match_leaves_title_and_messages_blank(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", sessionId="sess-1")

    sessions = claude_sessions.load_sessions(tmp_path)
    assert sessions[0].title == ""
    assert sessions[0].last_message == ""
    assert sessions[0].first_prompt == ""


def test_load_sessions_falls_back_to_cwd_when_no_transcript_match(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", sessionId="sess-1", cwd="/home/x/brand-new")

    sessions = claude_sessions.load_sessions(tmp_path)
    assert sessions[0].project == "brand-new"


def test_load_sessions_caches_unchanged_files(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    path = tmp_path / "1.json"
    _write_session_file(path, sessionId="sess-1")

    first = claude_sessions.load_sessions(tmp_path)
    second = claude_sessions.load_sessions(tmp_path)
    assert first[0] is second[0]


def test_load_sessions_reparses_changed_files(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    path = tmp_path / "1.json"
    _write_session_file(path, sessionId="sess-1", status="running")

    first = claude_sessions.load_sessions(tmp_path)
    assert first[0].status == "running"

    # Force a distinct mtime (some filesystems have coarse mtime resolution).
    import os
    import time

    _write_session_file(path, sessionId="sess-1", status="stopped")
    os.utime(path, (time.time() + 5, time.time() + 5))

    second = claude_sessions.load_sessions(tmp_path)
    assert second[0].status == "stopped"


def test_load_sessions_drops_stale_cache_entries(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    path = tmp_path / "1.json"
    _write_session_file(path, sessionId="sess-1")
    claude_sessions.load_sessions(tmp_path)
    assert path in claude_sessions._cache

    path.unlink()
    claude_sessions.load_sessions(tmp_path)
    assert path not in claude_sessions._cache


def test_parse_session_file_reads_the_spare_flag(tmp_path):
    spare_path = tmp_path / "1.json"
    plain_path = tmp_path / "2.json"
    _write_session_file(spare_path, spare=True)
    _write_session_file(plain_path)

    assert claude_sessions._parse_session_file(spare_path).spare is True
    assert claude_sessions._parse_session_file(plain_path).spare is False


def test_load_sessions_drops_a_session_whose_process_is_gone(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", pid=1, sessionId="dead")
    _write_session_file(tmp_path / "2.json", pid=2, sessionId="alive")

    sessions = claude_sessions.load_sessions(tmp_path, is_running=lambda pid: pid == 2)
    assert [s.session_id for s in sessions] == ["alive"]


def test_load_sessions_rechecks_a_cached_file_on_the_next_call(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", pid=1, sessionId="sess-1")
    running = {1}

    assert len(claude_sessions.load_sessions(tmp_path, is_running=running.__contains__)) == 1
    running.clear()
    assert claude_sessions.load_sessions(tmp_path, is_running=running.__contains__) == []


def test_load_sessions_merges_files_sharing_a_session_id_into_the_newer_process(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", pid=1, sessionId="same", updatedAt=1_700_000_000_000)
    _write_session_file(tmp_path / "2.json", pid=2, sessionId="same", updatedAt=1_700_000_900_000)

    sessions = claude_sessions.load_sessions(tmp_path, is_running=lambda pid: True)
    assert [(s.session_id, s.pid) for s in sessions] == [("same", 2)]


def test_load_sessions_breaks_a_timestamp_tie_with_the_higher_pid(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", pid=7, sessionId="same")
    _write_session_file(tmp_path / "2.json", pid=9, sessionId="same")

    assert [s.pid for s in claude_sessions.load_sessions(tmp_path)] == [9]


def test_load_sessions_drops_a_spare_worker(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", pid=1, sessionId="spare-one", spare=True)
    _write_session_file(tmp_path / "2.json", pid=2, sessionId="real")

    sessions = claude_sessions.load_sessions(tmp_path, is_running=lambda pid: True)
    assert [s.session_id for s in sessions] == ["real"]


def test_load_sessions_never_lets_a_dead_process_win_a_merge(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    _write_session_file(tmp_path / "1.json", pid=1, sessionId="same", updatedAt=1_700_000_000_000)
    _write_session_file(tmp_path / "2.json", pid=2, sessionId="same", updatedAt=1_700_000_900_000)

    sessions = claude_sessions.load_sessions(tmp_path, is_running=lambda pid: pid == 1)
    assert [(s.session_id, s.pid) for s in sessions] == [("same", 1)]


def test_parse_session_file_reads_waiting_for(tmp_path):
    path = tmp_path / "1234.json"
    _write_session_file(path, status="waiting", waitingFor="permission prompt")
    assert claude_sessions._parse_session_file(path).waiting_for == "permission prompt"


def test_parse_session_file_without_waiting_for_or_with_a_bad_one(tmp_path):
    path = tmp_path / "1234.json"
    _write_session_file(path)
    assert claude_sessions._parse_session_file(path).waiting_for == ""
    _write_session_file(path, waitingFor=5)
    assert claude_sessions._parse_session_file(path).waiting_for == ""


def test_load_sessions_leaves_out_the_summarisers_headless_runs(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path / "data"))
    _write_session_file(tmp_path / "1.json", pid=1, sessionId="own", cwd="/home/x/proj")
    _write_session_file(
        tmp_path / "2.json", pid=2, sessionId="run", cwd=str(tmp_path / "data" / ".ledger" / "summariser")
    )
    claude_sessions._cache.clear()

    sessions = claude_sessions.load_sessions(tmp_path, is_running=lambda pid: True)

    assert [s.session_id for s in sessions] == ["own"]
