"""Pickups are found by the backend's own loop, never by a read, and a handover saved over HTTP keeps the
session's current message count. The app runs its real lifespan; mock transcripts only."""

import asyncio
import json
import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.routing import iter_route_contexts

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.domain.session_memory import SessionMemory
from app.main import app
from app.repositories import claude_sessions, session_log_store as store
from app.repositories.db import connection, paths, snapshot
from app.services import (
    follow_up_service as service, project_init_service, project_repo_service, repo_target_service, session_log_service,
)
from log_events import logged, named  # noqa: F401  (fixture)
from test_api_data import TOKEN, _add_session, _client, _remote_client

CWD = "/h/alpha"
WALKED_PARAMS = {"session_id", "follow_up_id"}
NEVER = 3600


def _at(seconds):
    return (datetime.now(timezone.utc) + timedelta(seconds=seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    """Session `mock-a` with one message, and a live list wired as `deps.live` is."""
    write_config(isolated_db / "claude.json", {})
    for name in ("HOME", "USERPROFILE"):
        monkeypatch.setenv(name, str(isolated_db / "home"))
    monkeypatch.setenv("LEDGER_TRANSFER_DIR", str(isolated_db / "transfer"))
    monkeypatch.setattr(claude_sessions, "sessions_dir", lambda: isolated_db / "sessions")
    monkeypatch.setattr(snapshot, "_started", False)
    monkeypatch.setattr(snapshot.atexit, "register", lambda *a: None)
    monkeypatch.setattr(service, "_last_scan", 0.0)
    monkeypatch.setattr(service, "PICKUP_INTERVAL_SECONDS", NEVER, raising=False)
    # These would run external tools.
    monkeypatch.setattr(project_repo_service, "list_project_repos", lambda: [])
    monkeypatch.setattr(project_init_service, "list_project_init_statuses", lambda: [])
    monkeypatch.setattr(repo_target_service, "list_targets", lambda: [])
    monkeypatch.setattr(deps, "access_token", TOKEN)
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        on_refresh=SessionMemory().observe, is_running=lambda pid: True, read_handovers=True, ttl=0,
    ))

    class World:
        @staticmethod
        def session(session_id, text="build the parser", ts="2026-01-01T01:00:00Z"):
            _add_session(isolated_db, write_transcript, session_id, CWD, text=text, ts=ts)
            snapshot.refresh()

        @staticmethod
        def message(session_id, seconds=60, rescan=True):
            path = isolated_db / "projects" / paths.sanitize_project_path(CWD) / f"{session_id}.jsonl"
            line = {"type": "user", "timestamp": _at(seconds), "sessionId": session_id, "message": {"content": "more"}}
            with path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(line) + "\n")
            if rescan:
                snapshot.refresh()

        @staticmethod
        def handover(session_id):
            handover = session_log_service.save_handover(
                session_id, "## Goal\nx", f"handover-{session_id}.md", message_count=1
            )
            return service.create_for_handover(session_id, handover)["id"]

    World.session("mock-a")
    return World


def _stored():
    with connection.connect_history() as conn:
        return list(conn.iterdump())


def _status(follow_up_id):
    return store.get_follow_up(follow_up_id)["status"]


def _get_paths(session_ids, follow_up_ids):
    for route in iter_route_contexts(app.routes):
        if "GET" not in (getattr(route, "methods", None) or set()):
            continue
        params = set(route.param_convertors)
        if not params <= WALKED_PARAMS:
            continue
        for session_id in session_ids if "session_id" in params else [""]:
            for follow_up_id in follow_up_ids if "follow_up_id" in params else [0]:
                yield route.path.format(session_id=session_id, follow_up_id=follow_up_id)


def test_no_get_route_records_a_pickup(world):
    world.session("mock-c", text="write the docs")
    continued = world.handover("mock-a")
    prompted = world.handover("mock-c")
    world.message("mock-a")
    world.session("mock-b", f"Ledger follow-up FU-{prompted}", _at(60))

    with _client():
        before = _stored()
        for make_client in (_client, _remote_client):
            client = make_client()
            walked = list(_get_paths(["mock-a", "mock-b", "mock-c"], [continued, prompted]))
            assert f"/api/follow-ups/{continued}" in walked and "/api/timeline" in walked
            assert "/api/sessions/mock-a/handover/run" in walked
            for path in walked:
                assert client.get(path).status_code < 500, path
                assert _stored() == before, path
        assert _client().get(f"/api/follow-ups/{continued}").json()["follow_up"]["status"] == "waiting"


def test_the_loop_records_a_pickup_with_no_request_and_stops_with_the_app(world, monkeypatch):
    follow_up_id = world.handover("mock-a")
    world.message("mock-a")
    passes = []
    find_pickups = service.find_pickups
    monkeypatch.setattr(service, "find_pickups", lambda: passes.append(find_pickups()))
    monkeypatch.setattr(service, "PICKUP_INTERVAL_SECONDS", 0.01)

    with _client():
        deadline = time.monotonic() + 5
        while _status(follow_up_id) == "waiting" and time.monotonic() < deadline:
            time.sleep(0.01)

    assert _status(follow_up_id) == "done" and sum(passes) == 1
    ran = len(passes)
    time.sleep(0.1)
    assert len(passes) == ran


def test_nothing_is_left_watching_the_live_list_after_the_app_stops(world):
    follow_up_id = world.handover("mock-a")
    with _client():
        pass
    world.message("mock-a")

    deps.live.get()

    assert _status(follow_up_id) == "waiting"


def test_a_pass_that_raises_is_logged_and_the_loop_goes_on(world, monkeypatch, logged):
    passes = []

    def flaky():
        passes.append(1)
        if len(passes) == 1:
            raise RuntimeError("mock failure")

    monkeypatch.setattr(service, "find_pickups", flaky)

    async def run():
        task = asyncio.create_task(service.pickup_loop(0.01))
        await asyncio.sleep(0.2)
        task.cancel()

    asyncio.run(run())

    assert len(passes) >= 2
    [failure] = named(logged, "follow_up.pickup_failed")
    assert failure["severity_text"] == "ERROR" and failure["attributes"]["error_type"] == "RuntimeError"


def test_a_pass_with_nothing_waiting_reads_no_live_session(world, monkeypatch):
    monkeypatch.setattr(deps.live, "get", lambda: pytest.fail("the live list was read"))

    assert service.find_pickups() == 0


def _post_handover():
    response = _client().post("/api/sessions/mock-a/handover", json={"text": "## Goal\nx"})
    assert response.status_code in (200, 201), response.text
    return response.json()["follow_up"]["id"]


def test_a_message_seconds_after_a_posted_handover_picks_it_up(world):
    follow_up_id = _post_handover()
    world.message("mock-a", seconds=3)

    assert service.find_pickups() == 1
    assert _status(follow_up_id) == "done"


def test_a_posted_handover_counts_messages_the_snapshot_has_not_scanned_yet(world):
    world.message("mock-a", seconds=0, rescan=False)

    follow_up_id = _post_handover()
    snapshot.refresh()

    assert store.latest_handover("mock-a")["message_count"] == 2
    assert service.find_pickups() == 0
    assert _status(follow_up_id) == "waiting"
