"""The /api/terminals HTTP routes and the `terminal_id` on /api/live, against a fake session host."""

import json
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import deps
from app import main as app_main
from app.domain.device_pairing import Challenges, DeviceCredentials, PairRequests
from app.domain.live_snapshot import LiveSnapshot
from app.domain.pending_decisions import PendingDecisions
from app.domain.session_memory import SeenSession, SessionMemory
from app.domain.start_targets import StartTarget
from app.domain.terminal_tickets import TerminalTickets
from app.core.worktrees import WorktreeFolder
from app.infra.git_worktree import GitWorktreeError
from app.infra.terminal_host_client import (
    TerminalHostOutdatedError,
    TerminalHostUnavailableError,
    TerminalSpawnFailedError,
)
from app.repositories import claude_transcripts, settings_store
from app.repositories import claude_sessions
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.device_store import Device
from app.services.errors import RunningElsewhere
from app.services import device_service,session_service, settings_service, terminal_service, terminal_target_service
from log_events import events, named
from tests.test_device_pairing import Clock

TOKEN = "s3cret-token-value_0123456789"
TARGET = StartTarget(id="aaaaaaaaaaaaaaaa", path="C:\\repos\\app", label="app", kind="project",
                     project_path="C:\\repos\\app", guard_root="C:\\repos\\app")


def local():
    return TestClient(
        app_main.app, base_url="http://localhost", client=("127.0.0.1", 50000), headers={"X-Requested-With": "ledger"}
    )


def phone(device_credential=None):
    headers = {"X-Requested-With": "ledger", "Authorization": f"Bearer {TOKEN}"}
    if device_credential:
        headers["X-Ledger-Device"] = device_credential
    return TestClient(
        app_main.app, base_url="http://192.168.1.20:8501", client=("192.168.1.50", 5000), headers=headers
    )


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture(autouse=True)
def state(monkeypatch, tmp_path, clock):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "access_token", None)
    monkeypatch.setattr(deps, "pair_requests", PairRequests(clock=clock))
    monkeypatch.setattr(deps, "challenges", Challenges(clock=clock))
    monkeypatch.setattr(deps, "device_credentials", DeviceCredentials(clock=clock))
    monkeypatch.setattr(deps, "terminal_tickets", TerminalTickets(clock=clock))
    monkeypatch.setattr(device_service, "clock", clock)
    monkeypatch.setattr(device_service, "_stores", {})
    monkeypatch.setenv("LEDGER_DEVICES_PATH", str(tmp_path / "devices.json"))
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [TARGET])
    # TARGET's folder is not on disk; the folder-gone tests put the real check back.
    monkeypatch.setattr(terminal_service, "_folder_missing", lambda folder: False)
    # No real git in the start tests; the baseline tests give it a value.
    monkeypatch.setattr(terminal_service.git_changes, "rev_parse_head", lambda folder: None)
    # Never the real registry or a memory left over from another test.
    monkeypatch.setattr(deps, "session_memory", SessionMemory(clock=lambda: datetime(2026, 1, 1, 12, tzinfo=timezone.utc)))
    monkeypatch.setattr(deps, "live", LiveSnapshot(load_sessions=lambda: [], live_context=lambda sid, cwd: None,
                                                    git_branches=lambda ids: {}))


@pytest.fixture
def host():
    return deps.terminal_host


@pytest.fixture
def remote_ready(monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    deps.decisions.set_remote_mode(True, 8 * 3600)


@pytest.fixture
def paired_credential(clock):
    """A paired device with a live credential; returns (device id, credential)."""
    device_service._store().save(Device("dev-1", "Phone", {}, clock(), clock()))
    credential, _ = deps.device_credentials.issue("dev-1")
    return "dev-1", credential


def test_an_unpaired_remote_device_is_refused_and_nothing_starts(remote_ready, host):
    response = phone().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 403
    assert host.started == []


def test_every_terminal_route_refuses_an_unpaired_remote_device(remote_ready, host):
    host.add_session("s1")
    client = phone()

    statuses = [
        client.get("/api/terminals/targets").status_code,
        client.get("/api/terminals").status_code,
        client.delete("/api/terminals/s1").status_code,
        client.post("/api/terminals/s1/ticket").status_code,
        client.get("/api/terminals/s1/changes").status_code,
        client.get("/api/terminals/s1/changes/diff", params={"path": "a.txt"}).status_code,
    ]

    assert statuses == [403] * 6
    assert host.sessions["s1"]["status"] == "running"


def test_a_paired_device_is_refused_while_remote_mode_is_not_ready(monkeypatch, paired_credential, host):
    monkeypatch.setattr(deps, "access_token", TOKEN)  # the token exists but the gateway is not ready yet
    response = phone(paired_credential[1]).post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 403
    assert host.started == []


def test_a_paired_device_starts_a_session_and_is_recorded_as_its_starter(remote_ready, paired_credential, host):
    response = phone(paired_credential[1]).post(
        "/api/terminals", json={"target_id": TARGET.id, "cols": 100, "rows": 30}
    )

    assert response.status_code == 200
    assert host.started[0]["started_by"] == "dev-1"
    assert host.started[0]["target"]["path"] == TARGET.path
    assert (host.started[0]["cols"], host.started[0]["rows"]) == (100, 30)


def test_a_start_logs_the_session_target_mode_and_caller_once_after_it_succeeded(host, logged):
    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 200
    assert [e for e in events(logged) if e[0] == "terminal.start"] == [
        ("terminal.start", "INFO", {"session": "session-1", "target": TARGET.id, "mode": "new", "caller": "local"})
    ]
    assert "C:\\\\repos" not in json.dumps(logged)


def test_a_paired_devices_start_names_the_device_as_the_caller(remote_ready, paired_credential, host, logged):
    phone(paired_credential[1]).post("/api/terminals", json={"target_id": TARGET.id})

    assert named(logged, "terminal.start")[0]["attributes"]["caller"] == "dev-1"


def test_a_refused_start_logs_no_terminal_start(remote_ready, host, logged):
    host.fail_with = TerminalHostUnavailableError("no host")
    phone().post("/api/terminals", json={"target_id": TARGET.id})
    local().post("/api/terminals", json={"target_id": "ffffffffffffffff"})
    local().post("/api/terminals", json={"target_id": TARGET.id})

    assert named(logged, "terminal.start") == []


def test_a_start_over_the_limit_logs_no_terminal_start(host, logged):
    for number in range(4):
        host.add_session(f"busy-{number}")

    assert local().post("/api/terminals", json={"target_id": TARGET.id}).status_code == 409

    assert named(logged, "terminal.start") == []


def test_ending_a_session_logs_the_session_and_caller_and_an_unknown_one_logs_nothing(host, logged):
    host.add_session("s1")

    local().delete("/api/terminals/nope")
    local().delete("/api/terminals/s1")

    assert [e for e in events(logged) if e[0] == "terminal.end"] == [
        ("terminal.end", "INFO", {"session": "s1", "caller": "local"})
    ]


def test_a_raw_path_in_the_start_body_is_refused(host):
    for body in ({"target_id": TARGET.id, "path": "C:\\Windows"}, {"target_id": TARGET.id, "cwd": "C:\\"}):
        assert local().post("/api/terminals", json=body).status_code == 422

    assert host.started == []


def test_a_start_without_a_target_id_is_refused(host):
    assert local().post("/api/terminals", json={"path": "C:\\Windows"}).status_code == 422
    assert host.started == []


def test_a_local_start_works_with_remote_mode_off(host):
    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 200
    assert response.json()["id"] == "session-1"
    assert host.started[0]["started_by"] == "local"


def test_an_unknown_target_id_is_404_and_starts_nothing(host):
    response = local().post("/api/terminals", json={"target_id": "ffffffffffffffff"})

    assert response.status_code == 404
    assert host.started == []


def test_the_fifth_start_is_409_with_a_limit_message(host):
    client = local()
    for _ in range(4):
        assert client.post("/api/terminals", json={"target_id": TARGET.id}).status_code == 200

    response = client.post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 409
    assert response.json()["detail"] == (
        "4 of 4 portal sessions are running. The limit is set in Settings, under Terminals."
    )
    assert len(host.started) == 4


def test_the_limit_comes_from_the_setting_and_is_sent_to_the_host(host):
    settings_store.save_terminal_max_sessions(2)

    assert local().post("/api/terminals", json={"target_id": TARGET.id}).status_code == 200

    assert host.started[0]["max_running"] == 2


def test_lowering_the_limit_below_the_running_count_refuses_new_starts_and_names_both_numbers(host):
    for index in range(5):
        host.add_session(f"busy-{index}")
    settings_store.save_terminal_max_sessions(3)

    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 409
    assert response.json()["detail"].startswith("5 of 3 portal sessions are running.")
    assert all(s["status"] == "running" for s in host.sessions.values())


def test_a_host_still_running_old_sessions_is_409_with_its_message(host):
    host.fail_with = TerminalHostOutdatedError("the terminal session host was started by an older version")

    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 409
    assert "older version" in response.json()["detail"]


def test_an_unreachable_host_is_503(host):
    host.fail_with = TerminalHostUnavailableError("no host")

    assert local().post("/api/terminals", json={"target_id": TARGET.id}).status_code == 503


def test_a_spawn_failure_is_500_with_a_message(host):
    host.fail_with = TerminalSpawnFailedError("claude not found")

    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 500
    assert "claude not found" in response.json()["detail"]


def test_targets_lists_what_the_server_offers_locally_with_remote_mode_off():
    response = local().get("/api/terminals/targets")

    assert response.json()["targets"] == [
        {"id": TARGET.id, "label": "app", "kind": "project", "path": TARGET.path, "project_path": TARGET.project_path,
         "has_live_session": False}
    ]


def _live_in(monkeypatch, *folders):
    sessions = [_live_session(f"s{i}", pid=i + 1, cwd=folder) for i, folder in enumerate(folders)]
    monkeypatch.setattr(deps, "live", LiveSnapshot(load_sessions=lambda: sessions, live_context=lambda sid, cwd: None,
                                                    git_branches=lambda ids: {}))


@pytest.mark.parametrize("folder", ["C:\\repos\\app", "c:/REPOS/app/", "C:\\repos\\other\\..\\app"])
def test_a_target_with_a_live_session_in_its_folder_is_flagged_despite_case_and_slashes(monkeypatch, folder):
    _live_in(monkeypatch, folder)

    assert local().get("/api/terminals/targets").json()["targets"][0]["has_live_session"] is True


@pytest.mark.parametrize("folder", ["C:\\repos\\app2", "C:\\repos\\app\\sub", "C:\\repos"])
def test_a_target_is_not_flagged_when_the_live_session_is_in_another_folder(monkeypatch, folder):
    _live_in(monkeypatch, folder)

    assert local().get("/api/terminals/targets").json()["targets"][0]["has_live_session"] is False


def test_the_list_shows_portal_sessions(host):
    host.add_session("s1")

    assert [s["id"] for s in local().get("/api/terminals").json()["sessions"]] == ["s1"]


def test_ending_a_session_marks_it_exited_and_an_unknown_one_is_404(host):
    host.add_session("s1")

    assert local().delete("/api/terminals/s1").json()["status"] == "exited"
    assert local().delete("/api/terminals/nope").status_code == 404


def test_a_paired_device_gets_a_ticket_bound_to_itself(remote_ready, paired_credential, host):
    host.add_session("s1")

    body = phone(paired_credential[1]).post("/api/terminals/s1/ticket").json()

    assert deps.terminal_tickets.redeem(body["ticket"], "s1") == "dev-1"
    assert body["expires_at"] == pytest.approx(1030.0)


def test_a_local_ticket_is_bound_to_local(host):
    host.add_session("s1")

    body = local().post("/api/terminals/s1/ticket").json()

    assert deps.terminal_tickets.redeem(body["ticket"], "s1") == "local"


def test_a_ticket_for_an_unknown_session_is_404(host):
    assert local().post("/api/terminals/nope/ticket").status_code == 404


def _live_session(session_id, pid=1, cwd="/x/proj"):
    return ClaudeSession(
        pid=pid, session_id=session_id, cwd=cwd, name="n", status="busy", kind="interactive",
        entrypoint="cli", version="2.0", started_at=datetime(2026, 1, 1, 9), updated_at=datetime(2026, 1, 1, 10),
        status_updated_at=None, raw={}, project="proj",
    )


@pytest.fixture
def live(monkeypatch):
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_live_session("portal-1"), _live_session("own-terminal")],
        live_context=lambda sid, cwd: None,
        git_branches=lambda ids: {},
    )
    monkeypatch.setattr(deps, "live", snapshot)


def test_a_live_item_run_by_a_portal_session_carries_terminal_id(live, host):
    host.add_session("portal-1")

    items = {i["session_id"]: i for i in local().get("/api/live").json()["sessions"]}

    assert items["portal-1"]["terminal_id"] == "portal-1"
    assert "terminal_id" not in items["own-terminal"]


def test_an_exited_portal_session_gives_no_terminal_id(live, host):
    host.add_session("portal-1", status="exited")

    items = {i["session_id"]: i for i in local().get("/api/live").json()["sessions"]}

    assert "terminal_id" not in items["portal-1"]


def test_the_live_list_never_starts_the_host_and_survives_a_host_error(live, host):
    host.add_session("portal-1")
    host.if_running_fails = True

    response = local().get("/api/live")

    assert response.status_code == 200
    assert all("terminal_id" not in i for i in response.json()["sessions"])
    assert host.ensure_host_calls == 0


def test_an_unreachable_host_during_the_live_list_logs_a_warning_with_the_error_type_only(live, host, logged):
    host.if_running_fails = True

    local().get("/api/live")

    assert [e for e in events(logged) if e[0] == "terminal.live_lookup_failed"] == [
        ("terminal.live_lookup_failed", "WARNING", {"result": "host_unreachable", "error_type": "TerminalHostError"})
    ]
    assert "host is gone" not in json.dumps(logged)


def test_the_start_mode_defaults_to_new_and_new_is_what_the_host_gets(host):
    client = local()
    for body in ({}, {"mode": "new"}):
        assert client.post("/api/terminals", json={"target_id": TARGET.id, **body}).status_code == 200

    assert [(s["mode"], s["resume_id"]) for s in host.started] == [("new", None), ("new", None)]


@pytest.mark.parametrize("mode", ["fork", "resume"])
def test_an_unknown_start_mode_is_refused_and_starts_nothing(host, mode):
    response = local().post("/api/terminals", json={"target_id": TARGET.id, "mode": mode})

    assert response.status_code == 422
    assert host.started == []


def test_a_mode_does_not_let_a_path_through(host):
    body = {"target_id": TARGET.id, "mode": "continue", "path": "C:\\Windows"}

    assert local().post("/api/terminals", json=body).status_code == 422
    assert host.started == []


def test_the_limit_applies_to_continue(host, continue_world):
    for index in range(4):
        host.add_session(f"running-{index}")

    response = local().post("/api/terminals", json={"target_id": continue_world.id, "mode": "continue"})

    assert response.status_code == 409
    assert "4 of 4" in response.json()["detail"]
    assert host.started == []


def _transcript(session_id, cwd):
    return SimpleNamespace(session_id=session_id, cwd=cwd)


@pytest.fixture
def continue_world(monkeypatch, tmp_path):
    """A listed folder holding two past sessions, newest first, and nothing live."""
    folder = tmp_path / "app"
    folder.mkdir()
    target = StartTarget("c" * 16, str(folder), "app", "project", str(folder), str(folder))
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [target])
    transcripts = [_transcript("other-folder", str(tmp_path / "elsewhere")), _transcript(NEWEST, str(folder)),
                   _transcript("older", str(folder))]
    monkeypatch.setattr(claude_transcripts, "load_transcripts", lambda ids=None: transcripts)
    return target


NEWEST = "11111111-1111-4111-8111-111111111111"


def _continue(target):
    return local().post("/api/terminals", json={"target_id": target.id, "mode": "continue"})


def test_continue_resumes_the_folders_most_recent_session_by_its_id(host, continue_world):
    response = _continue(continue_world)

    assert response.status_code == 200
    started = host.started[0]
    assert (started["mode"], started["resume_id"]) == ("resume", NEWEST)
    assert started["target"]["path"] == continue_world.path
    assert started["target"]["guard_root"] == continue_world.guard_root
    assert started["max_running"] == 4


def test_continue_opens_the_portal_session_that_already_runs_the_latest_session(host, continue_world):
    host.add_session("portal-3", claude_session_id=NEWEST)

    response = _continue(continue_world)

    assert response.status_code == 200
    assert response.json()["id"] == "portal-3"
    assert host.started == []


def test_continue_is_409_with_the_session_id_when_it_runs_in_the_users_terminal(monkeypatch, host, continue_world):
    _use_live(monkeypatch, [_live_session(NEWEST)])

    response = _continue(continue_world)

    assert response.status_code == 409
    assert response.json()["session_id"] == NEWEST
    assert response.json()["state"] == "running_elsewhere"
    assert host.started == []


def test_continue_in_a_folder_with_no_session_is_404_and_starts_nothing(monkeypatch, host, continue_world):
    monkeypatch.setattr(claude_transcripts, "load_transcripts", lambda ids=None: [])

    response = _continue(continue_world)

    assert response.status_code == 404
    assert "no previous session" in response.json()["detail"]
    assert host.started == []


def test_a_start_in_a_project_sends_a_null_worktree(host):
    assert local().post("/api/terminals", json={"target_id": TARGET.id}).status_code == 200

    assert host.started[0]["target"]["worktree"] is None


BASELINE = "a" * 40


def test_a_new_start_sends_the_folders_head_as_the_baseline(monkeypatch, host):
    asked = []
    monkeypatch.setattr(terminal_service.git_changes, "rev_parse_head", lambda folder: asked.append(folder) or BASELINE)

    assert local().post("/api/terminals", json={"target_id": TARGET.id}).status_code == 200

    assert host.started[0]["base_commit"] == BASELINE
    assert asked == [TARGET.path]
    assert host.sessions["session-1"]["base_commit"] == BASELINE


def test_a_start_still_succeeds_when_the_folder_has_no_baseline(host):
    assert local().post("/api/terminals", json={"target_id": TARGET.id}).status_code == 200

    assert host.started[0]["base_commit"] is None


def test_a_continue_sends_the_baseline(monkeypatch, host, continue_world):
    monkeypatch.setattr(terminal_service.git_changes, "rev_parse_head", lambda folder: BASELINE)

    assert _continue(continue_world).status_code == 200

    assert host.started[0]["base_commit"] == BASELINE


def test_a_start_in_a_new_worktree_sends_its_name(host, repo_target):
    project, _git = repo_target

    assert local().post("/api/terminals", json=_new_worktree_body(project)).status_code == 200

    assert host.started[0]["target"]["worktree"] == "stop-print"


def test_a_list_row_carries_the_model_and_the_worktree_of_a_portal_session(host, diff):
    host.add_session("s1")
    host.sessions["s1"]["model"] = "claude-opus-4-5"
    host.sessions["s1"]["worktree"] = "feat"

    row = _rows()["s1"]

    assert row["model"] == "claude-opus-4-5" and row["worktree"] == "feat"


def test_a_resumed_portal_session_shows_terminal_id_in_the_live_list(monkeypatch, host):
    # The portal id differs from Claude's id (resume keeps the original one): they are linked by it.
    host.add_session("portal-9", claude_session_id="claude-original")
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_live_session("claude-original", pid=700), _live_session("own-terminal", pid=800)],
        live_context=lambda sid, cwd: None,
        git_branches=lambda ids: {},
    )
    monkeypatch.setattr(deps, "live", snapshot)

    items = {i["session_id"]: i for i in local().get("/api/live").json()["sessions"]}

    assert items["claude-original"]["terminal_id"] == "portal-9"
    assert "terminal_id" not in items["own-terminal"]
    listed = local().get("/api/terminals").json()["sessions"]
    assert [(s["id"], s["session_id"]) for s in listed if s["origin"] == "portal"] == [("portal-9", "claude-original")]


def test_a_live_item_is_not_linked_by_the_process_tree_any_more(monkeypatch, host):
    # Only the session id links: a portal session with another Claude id gives no terminal button.
    host.add_session("portal-9", claude_session_id="someone-else")
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [_live_session("claude-original", pid=700)],
        live_context=lambda sid, cwd: None, git_branches=lambda ids: {}))

    items = local().get("/api/live").json()["sessions"]

    assert all("terminal_id" not in i for i in items)


def test_two_registry_entries_for_one_session_give_one_live_item_linked_by_its_id(monkeypatch, host):
    host.add_session("portal-9", claude_session_id="shared-id")
    newer = _live_session("shared-id", pid=800)
    newer.updated_at = datetime(2026, 1, 1, 11)
    snapshot = LiveSnapshot(
        load_sessions=lambda: [newer, _live_session("shared-id", pid=700)],
        live_context=lambda sid, cwd: None,
        git_branches=lambda ids: {},
    )
    monkeypatch.setattr(deps, "live", snapshot)

    sessions = local().get("/api/live").json()["sessions"]

    assert len(sessions) == 1
    assert sessions[0]["session_id"] == "shared-id"
    assert sessions[0]["terminal_id"] == "portal-9"
    assert sessions[0]["pids"] == [800, 700]


def test_a_portal_session_with_no_live_entry_has_no_session_id(host):
    host.add_session("portal-1", claude_session_id=None)

    assert local().get("/api/terminals").json()["sessions"][0]["session_id"] is None


# --- every live session and recently ended ones ---------------------------------------------------------------


def _use_live(monkeypatch, sessions, memory=None):
    """A live snapshot over `sessions` (a mutable list) feeding the memory, like the real wiring."""
    memory = memory or deps.session_memory
    monkeypatch.setattr(deps, "session_memory", memory)
    snapshot = LiveSnapshot(load_sessions=lambda: list(sessions), live_context=lambda sid, cwd: None,
                            git_branches=lambda ids: {}, ttl=0, on_refresh=memory.observe)
    monkeypatch.setattr(deps, "live", snapshot)


def _rows():
    return {r["id"]: r for r in local().get("/api/terminals").json()["sessions"]}


def test_portal_rows_keep_their_old_fields_and_gain_the_new_ones(host):
    host.add_session("s1", claude_session_id=None)
    old_fields = dict(host.sessions["s1"])

    row = _rows()["s1"]

    assert {k: row[k] for k in old_fields if k != "session_id"} == {k: v for k, v in old_fields.items() if k != "session_id"}
    assert (row["origin"], row["session_id"], row["folder_exists"]) == ("portal", None, False)


def test_a_session_started_in_the_users_terminal_is_listed_as_running_without_an_exit_code(monkeypatch, host, tmp_path):
    session = _live_session("own-terminal")
    session.cwd = str(tmp_path)
    _use_live(monkeypatch, [session])

    row = _rows()["own-terminal"]

    assert (row["origin"], row["status"], row["session_id"], row["folder_exists"]) == ("terminal", "running", "own-terminal", True)
    assert row["label"] == "proj"
    assert "exit_code" not in row


def test_a_terminal_session_that_ends_stays_listed_as_exited_then_disappears(monkeypatch, host):
    now = [datetime(2026, 1, 1, 12, tzinfo=timezone.utc)]
    memory = SessionMemory(clock=lambda: now[0])
    sessions = [_live_session("own-terminal")]
    _use_live(monkeypatch, sessions, memory)
    _rows()
    sessions.clear()
    now[0] += timedelta(seconds=30)

    row = _rows()["own-terminal"]
    assert (row["origin"], row["status"], row["folder_exists"]) == ("terminal", "exited", False)
    assert row["ended_at"] == now[0].isoformat()
    assert "exit_code" not in row

    now[0] += timedelta(seconds=600)
    assert "own-terminal" not in _rows()


# --- line counts and mode per row ----------------------------------------------------------------------------


@pytest.fixture
def diff(monkeypatch):
    """A fake `git diff` helper with a movable clock for the 15 s cache: `.calls` lists the folders asked,
    `.answer` is what git answers (a DiffStat, or None for a failure) and `.now[0]` is the time."""
    from app.infra.git_diff import DiffStat
    from app.services import terminal_service

    class Diff:
        def __init__(self):
            self.calls = []
            self.answer = DiffStat(files=2, added=5, removed=1)
            self.now = [1000.0]

        def __call__(self, folder):
            self.calls.append(folder)
            return self.answer

    fake = Diff()
    monkeypatch.setattr(terminal_service.git_diff, "diff_stat", fake)
    monkeypatch.setattr(terminal_service, "_changes_clock", lambda: fake.now[0])
    monkeypatch.setattr(terminal_service, "_changes_cache", {})
    return fake


def test_a_portal_row_carries_its_permission_mode_and_the_folders_changes(host, diff, tmp_path):
    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path)
    host.sessions["s1"]["permission_mode"] = "acceptEdits"

    row = _rows()["s1"]

    assert row["permission_mode"] == "acceptEdits"
    assert row["changes"] == {"files": 2, "added": 5, "removed": 1}


def test_a_terminal_row_carries_the_folders_changes_and_no_mode(monkeypatch, host, diff, tmp_path):
    session = _live_session("own-terminal")
    session.cwd = str(tmp_path)
    _use_live(monkeypatch, [session])

    row = _rows()["own-terminal"]

    assert row["changes"] == {"files": 2, "added": 5, "removed": 1}
    assert "permission_mode" not in row


def test_a_clean_tree_reports_zeros_and_a_failure_reports_null(host, diff, tmp_path):
    from app.infra.git_diff import DiffStat

    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path)
    diff.answer = DiffStat(files=0, added=0, removed=0)
    assert _rows()["s1"]["changes"] == {"files": 0, "added": 0, "removed": 0}

    diff.now[0] += 16
    diff.answer = None
    assert _rows()["s1"]["changes"] is None


def test_two_lists_within_fifteen_seconds_run_git_once_per_folder(host, diff, tmp_path):
    host.add_session("s1")
    host.add_session("s2")
    host.sessions["s1"]["cwd"] = host.sessions["s2"]["cwd"] = str(tmp_path)

    _rows()
    diff.now[0] += 14
    _rows()

    assert diff.calls == [str(tmp_path)]


def test_git_runs_again_after_fifteen_seconds(host, diff, tmp_path):
    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path)

    _rows()
    diff.now[0] += 15
    _rows()

    assert diff.calls == [str(tmp_path), str(tmp_path)]


def test_a_git_failure_still_returns_the_list(host, diff, tmp_path):
    host.add_session("s1")
    host.add_session("s2")
    host.sessions["s1"]["cwd"] = str(tmp_path)
    diff.answer = None

    rows = _rows()

    assert set(rows) == {"s1", "s2"}
    assert rows["s1"]["changes"] is None
    assert rows["s2"]["changes"] is None


def test_a_portal_row_reports_its_model_and_task_count(host, diff):
    host.add_session("s1")
    host.sessions["s1"]["model"] = "claude-opus-4-5"
    host.sessions["s1"]["task_count"] = 2

    row = _rows()["s1"]

    assert row["model"] == "claude-opus-4-5" and row["task_count"] == 2


def test_a_portal_row_without_a_model_reports_null_and_zero_tasks(host, diff):
    host.add_session("s1")
    host.sessions["s1"].pop("model", None)
    host.sessions["s1"].pop("task_count", None)

    row = _rows()["s1"]

    assert row["model"] is None and row["task_count"] == 0


def test_a_console_terminal_row_reports_null_model_and_zero_tasks(monkeypatch, host, diff, tmp_path):
    session = _live_session("own-terminal")
    session.cwd = str(tmp_path)
    _use_live(monkeypatch, [session])

    row = _rows()["own-terminal"]

    assert row["model"] is None and row["task_count"] == 0


def test_the_list_returns_with_model_and_task_count_when_a_folder_is_not_a_git_work_tree(host, diff, tmp_path):
    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path)
    host.sessions["s1"]["model"] = "claude-opus-4-5"
    host.sessions["s1"]["task_count"] = 1
    diff.answer = None

    row = _rows()["s1"]

    assert row["changes"] is None
    assert row["model"] == "claude-opus-4-5" and row["task_count"] == 1


def test_a_missing_folder_gives_null_changes_without_running_git(host, diff, tmp_path):
    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path / "gone")

    assert _rows()["s1"]["changes"] is None
    assert diff.calls == []


def test_a_portal_session_is_listed_once_while_it_runs(monkeypatch, host):
    host.add_session("portal-1")
    _use_live(monkeypatch, [_live_session("portal-1"), _live_session("own-terminal")])

    sessions = local().get("/api/terminals").json()["sessions"]

    assert [(r["id"], r["origin"]) for r in sessions] == [("portal-1", "portal"), ("own-terminal", "terminal")]
    assert sessions[0]["session_id"] == "portal-1"


def test_a_resumed_portal_session_is_listed_once_while_running_and_after_it_ends(monkeypatch, host):
    host.add_session("portal-9", claude_session_id="claude-original")
    sessions = [_live_session("claude-original", pid=700)]
    _use_live(monkeypatch, sessions)

    running = local().get("/api/terminals").json()["sessions"]
    assert [(r["id"], r["session_id"]) for r in running] == [("portal-9", "claude-original")]

    sessions.clear()
    host.sessions["portal-9"]["status"] = "exited"
    after = local().get("/api/terminals").json()["sessions"]
    assert [r["id"] for r in after] == ["portal-9"]


def test_an_ended_session_a_portal_row_still_shows_is_not_listed_again(monkeypatch, host):
    host.add_session("portal-1", status="exited")
    sessions = [_live_session("portal-1")]
    _use_live(monkeypatch, sessions)
    _rows()
    sessions.clear()

    assert [r["id"] for r in local().get("/api/terminals").json()["sessions"]] == ["portal-1"]


# --- creating a worktree with the start ------------------------------------------------------------------------


class FakeGit:
    """Stands in for `GitWorktrees` (no git runs): makes the folder on `add`, like git does."""

    def __init__(self):
        self.added: list[tuple[str, str, str]] = []
        self.branches: set[str] = set()
        self.add_error = None

    def branch_exists(self, root, branch):
        return branch in self.branches

    def add(self, root, path, branch):
        if self.add_error:
            raise GitWorktreeError(self.add_error)
        self.added.append((root, path, branch))
        Path(path).mkdir(parents=True)


@pytest.fixture
def repo_target(monkeypatch, tmp_path):
    """A listed project that exists on disk (under pytest's base temp), a fake git, and `.trees` recognised."""
    repo = tmp_path / "app"
    repo.mkdir()
    project = StartTarget(id="bbbbbbbbbbbbbbbb", path=str(repo), label="app", kind="project",
                          project_path=str(repo), guard_root=str(repo))
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [project])
    monkeypatch.setattr(settings_service, "get_worktree_folders", lambda: [WorktreeFolder(".trees", False)])
    git = FakeGit()
    monkeypatch.setattr(terminal_target_service, "git_worktrees", git)
    return project, git


def _new_worktree_body(project, name="stop-print", kind="fix", **extra):
    return {"target_id": project.id, "new_worktree": {"name": name, "type": kind}, **extra}


def test_a_new_worktree_is_created_then_the_session_starts_in_it(host, repo_target):
    project, git = repo_target

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    worktree = str(Path(project.path) / ".trees" / "stop-print")
    assert response.status_code == 200
    assert git.added == [(project.path, worktree, "fix/stop-print")]
    assert host.started[0]["target"]["path"] == worktree
    assert host.started[0]["target"]["guard_root"] == project.path
    assert host.started[0]["mode"] == "new"


def test_a_new_worktree_logs_its_creation_before_the_start_and_no_full_path(host, repo_target, logged):
    project, git = repo_target

    local().post("/api/terminals", json=_new_worktree_body(project))

    terminal_events = [e for e in events(logged) if e[0] and e[0].startswith("terminal.")]
    assert [(name, level) for name, level, _ in terminal_events] == [
        ("terminal.create_worktree", "INFO"), ("terminal.start", "INFO"),
    ]
    assert terminal_events[0][2] == {"name": "app", "branch": "fix/stop-print"}
    assert terminal_events[1][2]["session"] == "session-1" and terminal_events[1][2]["mode"] == "new"
    assert str(Path(project.path).parent) not in json.dumps(logged)


def test_a_worktree_that_git_refused_logs_no_terminal_event(host, repo_target, logged):
    project, git = repo_target
    git.add_error = "fatal: refused"

    local().post("/api/terminals", json=_new_worktree_body(project))

    assert [e for e in events(logged) if e[0] and e[0].startswith("terminal.")] == []


@pytest.mark.parametrize("name", ["", "a b", "a/b", "a.b", "..\\x"])
def test_an_invalid_worktree_name_is_422_and_nothing_is_created_or_started(host, repo_target, name):
    project, git = repo_target

    response = local().post("/api/terminals", json=_new_worktree_body(project, name=name))

    assert response.status_code == 422
    assert git.added == []
    assert host.started == []


def test_an_existing_worktree_folder_is_409_naming_it_and_nothing_starts(host, repo_target):
    project, git = repo_target
    (Path(project.path) / ".trees" / "stop-print").mkdir(parents=True)

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    assert response.status_code == 409
    assert "stop-print" in response.json()["detail"]
    assert git.added == []
    assert host.started == []


def test_an_existing_branch_is_409_naming_it_and_nothing_starts(host, repo_target):
    project, git = repo_target
    git.branches.add("fix/stop-print")

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    assert response.status_code == 409
    assert "fix/stop-print" in response.json()["detail"]
    assert host.started == []


def test_a_git_failure_shows_gits_message_and_nothing_starts(host, repo_target):
    project, git = repo_target
    git.add_error = "fatal: 'x' is a missing but already registered worktree"

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    assert response.status_code == 500
    assert "already registered worktree" in response.json()["detail"]
    assert host.started == []


def test_a_failed_start_keeps_the_worktree_and_names_its_path(host, repo_target):
    project, git = repo_target

    async def failing_start(*args, **kwargs):
        raise TerminalHostOutdatedError("host is older and still runs sessions")

    host.start = failing_start  # the host answers the limit check, then refuses the start itself

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    worktree = Path(project.path) / ".trees" / "stop-print"
    assert response.status_code == 409
    assert str(worktree) in response.json()["detail"]
    assert worktree.is_dir()


def test_a_running_elsewhere_start_in_a_new_worktree_keeps_its_fields_and_names_the_kept_worktree(
    host, repo_target, monkeypatch
):
    project, git = repo_target

    async def refusing_begin(*args, **kwargs):
        raise RunningElsewhere("That session runs elsewhere.", "sess-1")

    monkeypatch.setattr(terminal_service, "_begin", refusing_begin)

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    worktree = Path(project.path) / ".trees" / "stop-print"
    body = response.json()
    assert response.status_code == 409
    assert "That session runs elsewhere." in body["detail"]
    assert f"The new worktree was kept at {worktree}." in body["detail"]
    assert body["state"] == "running_elsewhere" and body["session_id"] == "sess-1"


def test_a_worktree_request_is_refused_for_an_unknown_project_and_for_an_unrecognised_folder(
    host, repo_target, monkeypatch
):
    project, git = repo_target
    assert local().post("/api/terminals", json=_new_worktree_body(SimpleNamespace(id="ffffffffffffffff"))).status_code == 404

    monkeypatch.setattr(settings_service, "get_worktree_folders", lambda: [WorktreeFolder("trees", False)])
    response = local().post("/api/terminals", json=_new_worktree_body(project))

    assert response.status_code == 422
    assert ".trees" in response.json()["detail"]
    assert git.added == [] and host.started == []


def test_a_worktree_body_does_not_let_a_path_through(host, repo_target):
    project, git = repo_target
    body = _new_worktree_body(project)
    body["new_worktree"]["path"] = "C:\\Windows"

    assert local().post("/api/terminals", json=body).status_code == 422
    assert git.added == [] and host.started == []


# --- resume a listed session ---------------------------------------------------------------------

SESSION_ID = "0f6c1c2e-1d3b-4a8e-9c55-2b7f4e5a9d10"


@pytest.fixture
def resume_world(monkeypatch, tmp_path):
    """A project folder with a worktree and a subfolder on disk, offered as targets; no transcripts."""
    project = tmp_path / "app"
    worktree = project / ".trees" / "feat"
    sub = project / "api" / "src"
    for folder in (worktree, sub):
        folder.mkdir(parents=True)
    targets = [
        StartTarget("p" * 16, str(project), "app", "project", str(project), str(project)),
        StartTarget("w" * 16, str(worktree), "app / feat", "worktree", str(project), str(project)),
    ]
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: targets)
    monkeypatch.setattr(claude_transcripts, "load_transcripts", lambda ids=None: [])
    # These folders are real, so the real "is it there" check applies (the autouse stub says every folder exists).
    monkeypatch.setattr(terminal_service, "_folder_missing", lambda folder: not Path(folder).is_dir())
    return SimpleNamespace(project=project, worktree=worktree, sub=sub)


def _end_session_in(folder):
    """The memory saw the session live in `folder`, then not: an ended session."""
    deps.session_memory.observe([SeenSession(SESSION_ID, str(folder), "app")])
    deps.session_memory.observe([])


def _transcript_in(monkeypatch, folder):
    transcript = SimpleNamespace(session_id=SESSION_ID, cwd=str(folder))
    monkeypatch.setattr(claude_transcripts, "load_transcripts", lambda ids=None: [transcript])


def _resume():
    return local().post("/api/terminals/resume", json={"session_id": SESSION_ID})


def test_an_ended_session_resumes_in_its_worktree_with_the_projects_guard(host, resume_world):
    _end_session_in(resume_world.worktree)

    response = _resume()

    assert response.status_code == 200
    started = host.started[0]
    assert started["mode"] == "resume" and started["resume_id"] == SESSION_ID
    assert started["target"]["path"] == str(resume_world.worktree)
    assert started["target"]["guard_root"] == str(resume_world.project)


def test_a_resume_sends_a_new_baseline(monkeypatch, host, resume_world):
    _end_session_in(resume_world.worktree)
    monkeypatch.setattr(terminal_service.git_changes, "rev_parse_head", lambda folder: BASELINE)

    assert _resume().status_code == 200

    assert host.started[0]["base_commit"] == BASELINE


def test_a_resume_in_a_worktree_keeps_its_name(host, resume_world):
    _end_session_in(resume_world.worktree)

    assert _resume().status_code == 200

    assert host.started[0]["target"]["worktree"] == "feat"


def test_a_resume_in_a_project_subfolder_sends_no_worktree(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.sub)

    assert _resume().status_code == 200

    assert host.started[0]["target"]["worktree"] is None


def test_a_session_in_a_subfolder_resumes_in_that_exact_subfolder(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.sub)

    assert _resume().status_code == 200

    started = host.started[0]
    assert started["target"]["path"] == str(resume_world.sub)
    assert started["target"]["guard_root"] == str(resume_world.project)


def test_a_live_session_resumes_from_the_registry_folder(host, resume_world, monkeypatch):
    live = SimpleNamespace(session_id=SESSION_ID, cwd=str(resume_world.project))
    monkeypatch.setattr(deps.live, "cwd_for", lambda sid: live.cwd if sid == SESSION_ID else None)

    assert _resume().status_code == 200
    assert host.started[0]["target"]["path"] == str(resume_world.project)


def test_a_folder_outside_every_target_is_refused_and_starts_nothing(host, resume_world, monkeypatch, tmp_path):
    sibling = tmp_path / "app2"  # shares a name prefix with the project, but is not inside it
    sibling.mkdir()
    _transcript_in(monkeypatch, sibling)

    response = _resume()

    assert response.status_code == 403
    assert host.started == []


def test_a_folder_that_is_gone_is_refused_and_starts_nothing(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.project / "deleted")

    response = _resume()

    assert response.status_code == 422
    assert response.json() == {"detail": "That folder no longer exists.", "reason": "folder_missing"}
    assert host.started == [] and host.ensure_host_calls == 0


# --- start fresh after the folder is gone --------------------------------------------------------


def _start_fresh(client=None, session_id=SESSION_ID, **body):
    return (client or local()).post(f"/api/terminals/{session_id}/start-fresh", json=body)


def test_start_fresh_opens_a_new_empty_session_in_the_project_in_the_default_mode(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.project / ".trees" / "gone")

    response = _start_fresh(cols=100, rows=30)

    assert response.status_code == 200
    started = host.started[0]
    assert started["mode"] == "new" and started["resume_id"] is None
    assert started["permission_mode"] is None
    assert started["target"]["path"] == str(resume_world.project)
    assert started["target"]["guard_root"] == str(resume_world.project)
    assert (started["cols"], started["rows"], started["started_by"]) == (100, 30, "local")
    assert response.json()["id"] == "session-1"


def test_start_fresh_leaves_the_old_session_as_it_was(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.project / ".trees" / "gone")
    host.add_session("old", claude_session_id=SESSION_ID)
    host.sessions["old"]["cwd"] = str(resume_world.project / ".trees" / "gone")
    before = dict(host.sessions["old"])

    assert _start_fresh(session_id="old").status_code == 200

    assert host.sessions["old"] == before
    assert host.started[0]["target"]["path"] == str(resume_world.project)


def test_start_fresh_is_refused_when_the_project_folder_is_gone_too(host, resume_world, monkeypatch):
    project = resume_world.project
    _transcript_in(monkeypatch, project / ".trees" / "gone")
    monkeypatch.setattr(terminal_service, "_folder_missing", lambda folder: Path(folder) == project)

    response = _start_fresh()

    assert response.status_code == 422
    assert response.json() == {"detail": "That folder no longer exists.", "reason": "folder_missing"}
    assert host.started == [] and host.ensure_host_calls == 0


def _known_projects(monkeypatch, *paths):
    """The real known-project lookup, fed by a stubbed project list."""
    monkeypatch.setattr(terminal_target_service.project_service, "list_projects",
                        lambda: [SimpleNamespace(path=str(p)) for p in paths])
    monkeypatch.setattr(settings_service, "get_worktree_folders", lambda: [WorktreeFolder(".trees", False)])


def test_start_fresh_is_422_when_the_project_that_held_the_removed_worktree_is_gone_too(
    host, resume_world, monkeypatch, tmp_path
):
    gone = tmp_path / "jdoe-gone"  # never created: not a target, but still a known project
    _known_projects(monkeypatch, gone)
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [])
    _transcript_in(monkeypatch, gone / ".trees" / "feat")

    response = _start_fresh()

    assert response.status_code == 422
    assert response.json() == {"detail": "That folder no longer exists.", "reason": "folder_missing"}
    assert host.started == [] and host.ensure_host_calls == 0


def test_start_fresh_stays_403_for_a_folder_in_no_known_project(host, resume_world, monkeypatch, tmp_path):
    _known_projects(monkeypatch, tmp_path / "jdoe-gone")
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [])
    _transcript_in(monkeypatch, tmp_path / "jdoe-gone2" / ".trees" / "feat")  # shares only a name prefix

    response = _start_fresh()

    assert response.status_code == 403
    assert host.started == [] and host.ensure_host_calls == 0


def test_start_fresh_is_refused_for_a_folder_outside_the_listed_projects(host, resume_world, monkeypatch, tmp_path):
    _transcript_in(monkeypatch, tmp_path / "elsewhere")

    response = _start_fresh()

    assert response.status_code == 403
    assert host.started == []


def test_start_fresh_is_404_for_an_unknown_session(host, resume_world):
    assert _start_fresh().status_code == 404
    assert host.started == []


def test_start_fresh_at_the_limit_is_409_with_the_limit_reason(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.project / ".trees" / "gone")
    for index in range(4):
        host.add_session(f"running-{index}")

    response = _start_fresh()

    assert response.status_code == 409
    assert response.json()["reason"] == "limit"
    assert host.started == []


def test_start_fresh_takes_no_path(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.project / ".trees" / "gone")

    assert _start_fresh(path="C:\\Windows").status_code == 422
    assert host.started == []


def test_an_unpaired_remote_device_cannot_start_fresh(remote_ready, host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.project / ".trees" / "gone")

    assert _start_fresh(phone()).status_code == 403
    assert host.started == []


def test_a_paired_device_starts_fresh_and_is_recorded_as_its_starter(
    remote_ready, paired_credential, host, resume_world, monkeypatch
):
    _transcript_in(monkeypatch, resume_world.project / ".trees" / "gone")

    response = _start_fresh(phone(paired_credential[1]))

    assert response.status_code == 200
    assert host.started[0]["started_by"] == "dev-1"


def test_a_resume_of_a_session_whose_folder_is_gone_never_reaches_the_host(host, resume_world, monkeypatch):
    _transcript_in(monkeypatch, resume_world.worktree / "deleted")

    response = _resume()

    assert response.status_code == 422
    assert response.json()["reason"] == "folder_missing"
    assert host.started == [] and host.ensure_host_calls == 0


def test_a_list_row_carries_the_hosts_folder_missing_flag(host):
    host.add_session("s1")
    host.sessions["s1"]["folder_missing"] = True

    row = local().get("/api/terminals").json()["sessions"][0]

    assert row["folder_missing"] is True


def test_a_list_row_is_folder_missing_when_the_host_says_false_but_the_folder_is_gone(host, tmp_path):
    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path / "gone")
    host.sessions["s1"]["folder_missing"] = False

    row = local().get("/api/terminals").json()["sessions"][0]

    assert row["folder_missing"] is True


def test_a_list_row_keeps_the_hosts_latched_flag_when_the_folder_is_back(host, tmp_path):
    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path)
    host.sessions["s1"]["folder_missing"] = True

    row = local().get("/api/terminals").json()["sessions"][0]

    assert row["folder_missing"] is True


def test_a_list_row_without_the_hosts_flag_falls_back_to_the_folder_check(host, tmp_path):
    host.add_session("s1")
    host.sessions["s1"]["cwd"] = str(tmp_path)
    host.add_session("s2")
    host.sessions["s2"]["cwd"] = str(tmp_path / "gone")

    rows = {r["id"]: r for r in local().get("/api/terminals").json()["sessions"]}

    assert (rows["s1"]["folder_missing"], rows["s2"]["folder_missing"]) == (False, True)


def test_resume_is_409_when_four_sessions_already_run(host, resume_world):
    _end_session_in(resume_world.worktree)
    for index in range(4):
        host.add_session(f"running-{index}")

    response = _resume()

    assert response.status_code == 409
    assert "limit" in response.json()["detail"]
    assert host.started == []


def test_an_unknown_session_id_is_404_and_starts_nothing(host, resume_world):
    assert _resume().status_code == 404
    assert host.started == []


def test_the_resume_body_takes_only_a_uuid_session_id(host, resume_world):
    _end_session_in(resume_world.worktree)
    bodies = ({"session_id": "not-a-uuid"}, {"session_id": SESSION_ID, "path": "C:\\Windows"}, {})

    assert [local().post("/api/terminals/resume", json=b).status_code for b in bodies] == [422, 422, 422]
    assert host.started == []


def test_an_unpaired_remote_device_cannot_resume(remote_ready, host, resume_world):
    _end_session_in(resume_world.worktree)

    response = phone().post("/api/terminals/resume", json={"session_id": SESSION_ID})

    assert response.status_code == 403
    assert host.started == []


def test_resume_opens_the_portal_session_that_already_runs_it_and_starts_nothing(host, resume_world):
    host.add_session("portal-3", claude_session_id=SESSION_ID)

    response = _resume()

    assert response.status_code == 200
    assert response.json()["id"] == "portal-3"
    assert host.started == []


def test_an_exited_portal_session_does_not_count_as_running_the_session(host, resume_world):
    host.add_session("portal-3", status="exited", claude_session_id=SESSION_ID)
    _end_session_in(resume_world.worktree)

    response = _resume()

    assert response.status_code == 200
    assert host.started[0]["resume_id"] == SESSION_ID


def test_resume_is_409_when_a_process_outside_the_portal_runs_the_session(monkeypatch, host, resume_world):
    _use_live(monkeypatch, [_live_session(SESSION_ID, cwd=str(resume_world.worktree))])

    response = _resume()

    assert response.status_code == 409
    assert response.json()["state"] == "running_elsewhere"
    assert response.json()["session_id"] == SESSION_ID
    assert host.started == []


def test_resume_sends_the_limit_setting_and_refuses_with_the_limit_message(host, resume_world):
    _end_session_in(resume_world.worktree)
    settings_store.save_terminal_max_sessions(2)
    for index in range(2):
        host.add_session(f"running-{index}")

    response = _resume()

    assert response.status_code == 409
    assert response.json()["detail"] == (
        "2 of 2 portal sessions are running. The limit is set in Settings, under Terminals."
    )
    assert host.started == []


def test_resume_against_a_busy_old_host_is_409_with_its_message(host, resume_world):
    _end_session_in(resume_world.worktree)
    host.fail_with = TerminalHostOutdatedError("host is older and still runs sessions")

    response = _resume()

    assert response.status_code == 409
    assert "older" in response.json()["detail"]


# --- where a session runs ---------------------------------------------------------------------


def _state(session_id=SESSION_ID, client=None):
    return (client or local()).get(f"/api/terminals/sessions/{session_id}/state")


def test_a_session_a_portal_session_runs_is_in_portal_with_its_portal_id(host, resume_world):
    host.add_session("portal-3", claude_session_id=SESSION_ID)
    host.add_session("portal-4")
    _end_session_in(resume_world.worktree)

    body = _state().json()

    assert Path(body.pop("folder")) == resume_world.worktree
    assert body == {"state": "in_portal", "portal_id": "portal-3", "folder_exists": True, "running": 2,
                    "max_running": 4}


def test_a_live_session_the_portal_did_not_start_is_running_elsewhere(monkeypatch, host, resume_world):
    _use_live(monkeypatch, [_live_session(SESSION_ID, cwd=str(resume_world.worktree))])

    body = _state().json()

    assert body["state"] == "running_elsewhere"
    assert "portal_id" not in body
    assert body["folder_exists"] is True


def test_an_unlisted_session_is_ended_and_the_limit_is_the_setting(host, resume_world):
    settings_store.save_terminal_max_sessions(7)
    _end_session_in(resume_world.worktree / "gone")

    body = _state().json()

    assert Path(body.pop("folder")) == resume_world.worktree / "gone"
    assert body == {"state": "ended", "folder_exists": False, "running": 0, "max_running": 7}


def test_a_session_with_no_recorded_folder_has_no_folder(host, resume_world):
    body = _state("mock-unknown-session").json()

    assert body["folder"] is None
    assert body["folder_exists"] is False


def test_a_stale_registry_file_with_a_dead_pid_counts_as_ended(monkeypatch, host, resume_world, tmp_path):
    registry = tmp_path / "sessions"
    registry.mkdir()
    record = {"pid": 4242, "sessionId": SESSION_ID, "cwd": str(resume_world.worktree), "status": "busy"}
    (registry / "4242.json").write_text(json.dumps(record), encoding="utf-8")
    alive = {4242}

    def snapshot():
        return LiveSnapshot(
            load_sessions=lambda: claude_sessions.load_sessions(registry, is_running=lambda pid: pid in alive),
            live_context=lambda sid, cwd: None, git_branches=lambda ids: {}, ttl=0)

    monkeypatch.setattr(deps, "live", snapshot())
    assert _state().json()["state"] == "running_elsewhere"

    alive.clear()  # the process died and left its file behind

    assert _state().json()["state"] == "ended"


def test_the_state_route_follows_the_other_terminal_routes_access_rules(remote_ready, paired_credential, host):
    assert _state(client=phone()).status_code == 403
    assert _state(client=phone(paired_credential[1])).status_code == 200
    assert _state().status_code == 200


def test_the_state_route_takes_only_a_plain_session_id(host):
    assert _state("not/an id").status_code == 404


# --- GET /api/terminals/{id}/history ---------------------------------------------------------------

CLAUDE_ID = "claude-hist"


@pytest.fixture
def transcript_of_250(tmp_path, monkeypatch, host):
    """A portal session whose transcript holds 250 messages (uuid m000 oldest to m249 newest)."""
    path = tmp_path / "hist.jsonl"
    lines = [
        {"type": "user" if i % 2 == 0 else "assistant", "uuid": f"m{i:03}", "timestamp": "2024-01-01T10:00:00Z",
         "message": {"content": f"text {i}"}}
        for i in range(250)
    ]
    lines.insert(5, {"type": "system", "uuid": "skipped"})  # not a message: must not shift the positions
    path.write_text("\n".join(json.dumps(line) for line in lines) + "\n", encoding="utf-8")
    monkeypatch.setattr(session_service, "transcript_file", lambda session_id: path if session_id == CLAUDE_ID else None)
    host.add_session("portal-h", claude_session_id=CLAUDE_ID)
    return path


def _uuids(response):
    return [entry["uuid"] for entry in response.json()["entries"]]


def test_history_returns_the_newest_200_oldest_first_with_a_cursor(transcript_of_250):
    response = local().get("/api/terminals/portal-h/history")

    assert response.status_code == 200
    assert _uuids(response) == [f"m{i:03}" for i in range(50, 250)]
    assert response.json()["next_before"] == 50
    assert response.json()["entries"][-1]["text"] == "text 249"


def test_history_marks_a_failed_tool_result_with_is_error(tmp_path, monkeypatch, host):
    path = tmp_path / "failed.jsonl"
    lines = [
        {"type": "user", "uuid": "r1", "timestamp": "2024-01-01T10:00:00Z",
         "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "exit 1", "is_error": True}]}},
        {"type": "user", "uuid": "r2", "timestamp": "2024-01-01T10:00:01Z",
         "message": {"content": [{"type": "tool_result", "tool_use_id": "t2", "content": "fine"}]}},
    ]
    path.write_text("\n".join(json.dumps(line) for line in lines) + "\n", encoding="utf-8")
    monkeypatch.setattr(session_service, "transcript_file", lambda session_id: path if session_id == CLAUDE_ID else None)
    host.add_session("portal-h", claude_session_id=CLAUDE_ID)

    entries = local().get("/api/terminals/portal-h/history").json()["entries"]

    assert [entry.get("is_error") for entry in entries] == [True, None]
    assert [entry.get("tool_use_id") for entry in entries] == ["t1", "t2"]


def test_history_before_the_cursor_returns_the_earlier_entries_and_ends_with_null(transcript_of_250):
    response = local().get("/api/terminals/portal-h/history", params={"before": 50})

    assert _uuids(response) == [f"m{i:03}" for i in range(50)]
    assert response.json()["next_before"] is None


def test_history_limit_is_honoured_and_capped_at_200(transcript_of_250):
    small = local().get("/api/terminals/portal-h/history", params={"limit": 3})

    assert _uuids(small) == ["m247", "m248", "m249"]
    assert small.json()["next_before"] == 247
    assert local().get("/api/terminals/portal-h/history", params={"limit": 201}).status_code == 422
    assert local().get("/api/terminals/portal-h/history", params={"before": -1}).status_code == 422


def test_history_is_404_for_an_unknown_session_or_one_with_no_claude_id_yet(host):
    host.add_session("portal-new", claude_session_id=None)

    assert local().get("/api/terminals/portal-new/history").status_code == 404
    assert local().get("/api/terminals/nope/history").status_code == 404


def test_history_is_empty_when_the_transcript_is_not_written_yet(monkeypatch, host):
    monkeypatch.setattr(session_service, "transcript_file", lambda session_id: None)
    host.add_session("portal-h", claude_session_id=CLAUDE_ID)

    response = local().get("/api/terminals/portal-h/history")

    assert response.json() == {"entries": [], "next_before": None}


def test_history_follows_the_other_terminal_routes_access_rules(remote_ready, paired_credential, transcript_of_250):
    assert phone().get("/api/terminals/portal-h/history").status_code == 403
    assert phone(paired_credential[1]).get("/api/terminals/portal-h/history").status_code == 200


# --- GET /api/terminals/{id}/tasks/{task_id}/output ------------------------------------------------

TASK_URL = "/api/terminals/portal-t/tasks/task-1/output"
TASK_TEXT = "mock secret build output line"


@pytest.fixture
def listed_task(host):
    host.add_session("portal-t")
    host.task_outputs[("portal-t", "task-1")] = {"text": TASK_TEXT, "truncated": True, "source": "file"}


def test_a_listed_tasks_output_is_returned_with_its_source_and_truncation(listed_task):
    response = local().get(TASK_URL)

    assert response.status_code == 200
    assert response.json() == {"text": TASK_TEXT, "truncated": True, "source": "file"}


def test_a_task_output_is_404_for_an_unknown_task_or_session(listed_task):
    unknown_task = local().get("/api/terminals/portal-t/tasks/nope/output")
    unknown_session = local().get("/api/terminals/nope/tasks/task-1/output")

    assert unknown_task.status_code == 404
    assert unknown_session.status_code == 404
    assert "no such terminal session or task" in json.dumps(unknown_task.json())


def test_a_task_output_is_refused_without_the_token_or_the_device_proof(remote_ready, paired_credential, listed_task):
    no_token = TestClient(
        app_main.app, base_url="http://192.168.1.20:8501", client=("192.168.1.50", 5000),
        headers={"X-Requested-With": "ledger"},
    )

    assert no_token.get(TASK_URL).status_code == 401
    assert phone().get(TASK_URL).status_code == 403
    assert phone(paired_credential[1]).get(TASK_URL).status_code == 200


def test_reading_a_task_output_logs_ids_source_and_size_but_not_the_text(listed_task, logged):
    local().get(TASK_URL)

    assert [e for e in events(logged) if e[0] == "terminal.task_output"] == [
        ("terminal.task_output", "INFO",
         {"session": "portal-t", "task": "task-1", "source": "file", "size": len(TASK_TEXT), "truncated": True})
    ]
    assert TASK_TEXT not in json.dumps(logged)


# --- the list's counts, the start permission mode and the failure reasons ---------------------------------


def test_the_list_reports_running_portal_sessions_and_the_limit_without_the_ended_one(host):
    settings_store.save_terminal_max_sessions(4)
    host.add_session("run-1")
    host.add_session("run-2")
    host.add_session("done", status="exited")

    body = local().get("/api/terminals").json()

    assert (body["running"], body["max_running"]) == (2, 4)
    assert {s["id"] for s in body["sessions"]} == {"run-1", "run-2", "done"}


def test_sessions_outside_the_portal_do_not_count_as_running(monkeypatch, host):
    live = [_live_session(f"own-{n}", pid=n) for n in range(3)]
    _use_live(monkeypatch, live)

    body = local().get("/api/terminals").json()

    assert len(body["sessions"]) == 3 and all(r["origin"] == "terminal" for r in body["sessions"])
    assert body["running"] == 0


def test_the_lists_running_count_is_the_one_the_refusal_uses(host):
    settings_store.save_terminal_max_sessions(2)
    host.add_session("run-1")
    host.add_session("run-2")

    body = local().get("/api/terminals").json()
    refusal = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert (body["running"], body["max_running"]) == (2, 2)
    assert refusal.status_code == 409 and refusal.json()["detail"].startswith("2 of 2 portal sessions")


@pytest.mark.parametrize("value", ["default", "acceptEdits", "plan", "bypassPermissions"])
def test_a_start_carries_its_permission_mode_to_the_host_and_the_pc_may_use_every_one(host, value):
    response = local().post("/api/terminals", json={"target_id": TARGET.id, "permission_mode": value})

    assert response.status_code == 200
    assert host.started[0]["permission_mode"] == value
    assert response.json()["permission_mode"] == value


def test_a_start_without_a_permission_mode_sends_none_and_the_session_is_in_default(host):
    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert host.started[0]["permission_mode"] is None
    assert response.json()["permission_mode"] == "default"


def test_an_unknown_permission_mode_is_422_and_starts_nothing(host):
    response = local().post("/api/terminals", json={"target_id": TARGET.id, "permission_mode": "everything"})

    assert response.status_code == 422
    assert host.started == []


def test_a_paired_device_is_refused_auto_approve_and_nothing_starts(remote_ready, paired_credential, host):
    response = phone(paired_credential[1]).post(
        "/api/terminals", json={"target_id": TARGET.id, "permission_mode": "bypassPermissions"}
    )

    assert response.status_code == 403
    assert host.started == [] and host.sessions == {}


def test_a_paired_device_may_start_in_the_other_modes(remote_ready, paired_credential, host):
    response = phone(paired_credential[1]).post(
        "/api/terminals", json={"target_id": TARGET.id, "permission_mode": "plan"}
    )

    assert response.status_code == 200
    assert host.started[0]["permission_mode"] == "plan"


def test_a_refused_auto_approve_creates_no_worktree(remote_ready, paired_credential, host, repo_target):
    project, git = repo_target

    response = phone(paired_credential[1]).post(
        "/api/terminals", json=_new_worktree_body(project, permission_mode="bypassPermissions")
    )

    assert response.status_code == 403
    assert git.added == [] and not (Path(project.path) / ".trees").exists()
    assert host.started == []


def test_continue_with_a_permission_mode_resumes_the_latest_session_in_that_mode(host, continue_world):
    response = local().post(
        "/api/terminals", json={"target_id": continue_world.id, "mode": "continue", "permission_mode": "acceptEdits"}
    )

    assert response.status_code == 200
    assert (host.started[0]["mode"], host.started[0]["resume_id"]) == ("resume", NEWEST)
    assert host.started[0]["permission_mode"] == "acceptEdits"


def test_a_vanished_folder_is_refused_with_its_reason_before_the_host_is_called(monkeypatch, host):
    monkeypatch.setattr(terminal_service, "_folder_missing", lambda folder: not Path(folder).is_dir())

    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 422
    assert response.json() == {"detail": "That folder no longer exists.", "reason": "folder_missing"}
    assert host.started == [] and host.ensure_host_calls == 0


def test_an_existing_worktree_folder_has_the_worktree_exists_reason_and_the_same_text(host, repo_target):
    project, git = repo_target
    (Path(project.path) / ".trees" / "stop-print").mkdir(parents=True)

    body = local().post("/api/terminals", json=_new_worktree_body(project)).json()

    assert body["reason"] == "worktree_exists"
    assert body["detail"].startswith("the folder ") and body["detail"].endswith(" already exists")


def test_an_existing_branch_has_the_worktree_exists_reason(host, repo_target):
    project, git = repo_target
    git.branches.add("fix/stop-print")

    body = local().post("/api/terminals", json=_new_worktree_body(project)).json()

    assert body == {"detail": "the branch fix/stop-print already exists", "reason": "worktree_exists"}


def test_the_limit_refusal_has_the_limit_reason_and_the_same_text(host):
    for index in range(4):
        host.add_session(f"busy-{index}")

    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 409
    assert response.json() == {
        "detail": "4 of 4 portal sessions are running. The limit is set in Settings, under Terminals.",
        "reason": "limit",
    }


def test_a_new_worktree_start_at_the_limit_creates_no_worktree_and_has_the_limit_reason(host, repo_target):
    project, git = repo_target
    for index in range(4):
        host.add_session(f"busy-{index}")

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    assert response.status_code == 409
    assert response.json() == {
        "detail": "4 of 4 portal sessions are running. The limit is set in Settings, under Terminals.",
        "reason": "limit",
    }
    assert git.added == [] and not (Path(project.path) / ".trees" / "stop-print").exists()
    assert host.started == []


def test_other_failures_carry_no_reason(host):
    host.fail_with = TerminalSpawnFailedError("claude not found")

    assert "reason" not in local().post("/api/terminals", json={"target_id": TARGET.id}).json()


# --- GET /api/terminals/{id}/changes and /changes/diff ---


def _git(folder, *args):
    subprocess.run(
        ["git", "-c", "user.name=testuser", "-c", "user.email=testuser@example.com", *args],
        cwd=folder, check=True, capture_output=True,
    )


def _changes_repo(tmp_path):
    """A repo with one commit and an edited file; returns (folder, base commit)."""
    folder = tmp_path / "repo"
    folder.mkdir()
    _git(folder, "init")
    (folder / "a.txt").write_text("one\ntwo\n")
    _git(folder, "add", ".")
    _git(folder, "commit", "-m", "first")
    base = subprocess.run(
        ["git", "rev-parse", "HEAD"], cwd=folder, check=True, capture_output=True, text=True
    ).stdout.strip()
    (folder / "a.txt").write_text("one\nthree\n")
    return folder, base


def _changes_session(host, folder, base, status="running"):
    host.add_session("s1", status=status)
    host.sessions["s1"]["cwd"] = str(folder)
    host.sessions["s1"]["base_commit"] = base


def test_the_changes_list_names_the_files_changed_since_the_session_started(host, tmp_path):
    folder, base = _changes_repo(tmp_path)
    (folder / "new.txt").write_text("x\n")
    _changes_session(host, folder, base)

    response = local().get("/api/terminals/s1/changes")

    assert response.status_code == 200
    body = response.json()
    assert body["available"] is True and body["reason"] is None and body["truncated"] is False
    assert body["base_commit_short"] == base[:7]
    assert sorted(f["path"] for f in body["files"]) == ["a.txt", "new.txt"]
    edited = next(f for f in body["files"] if f["path"] == "a.txt")
    assert edited == {"path": "a.txt", "added": 1, "deleted": 1, "binary": False, "committed": False}


def test_an_ended_session_whose_folder_exists_still_returns_its_changes(host, tmp_path):
    folder, base = _changes_repo(tmp_path)
    _changes_session(host, folder, base, status="exited")

    body = local().get("/api/terminals/s1/changes").json()

    assert body["available"] is True
    assert [f["path"] for f in body["files"]] == ["a.txt"]


def test_the_file_diff_gives_hunks_of_numbered_lines(host, tmp_path):
    folder, base = _changes_repo(tmp_path)
    _changes_session(host, folder, base)

    response = local().get("/api/terminals/s1/changes/diff", params={"path": "a.txt"})

    assert response.status_code == 200
    body = response.json()
    assert (body["available"], body["reason"], body["path"], body["binary"], body["truncated"]) == (
        True, None, "a.txt", False, False
    )
    lines = body["hunks"][0]
    assert {"kind": "removed", "old_no": 2, "new_no": None, "text": "two"} in lines
    assert {"kind": "added", "old_no": None, "new_no": 2, "text": "three"} in lines


def test_changes_for_an_unknown_session_is_404(host):
    assert local().get("/api/terminals/nope/changes").status_code == 404
    assert local().get("/api/terminals/nope/changes/diff", params={"path": "a.txt"}).status_code == 404


@pytest.mark.parametrize("path", ["../x", "/etc/passwd", "C:\\Windows\\win.ini", "nope.txt"])
def test_a_diff_path_that_is_not_in_the_list_is_404(host, tmp_path, path):
    folder, base = _changes_repo(tmp_path)
    _changes_session(host, folder, base)

    assert local().get("/api/terminals/s1/changes/diff", params={"path": path}).status_code == 404


def test_a_diff_without_a_usable_path_is_refused_by_validation(host, tmp_path):
    folder, base = _changes_repo(tmp_path)
    _changes_session(host, folder, base)
    client = local()

    assert client.get("/api/terminals/s1/changes/diff").status_code == 422
    assert client.get("/api/terminals/s1/changes/diff", params={"path": ""}).status_code == 422
    assert client.get("/api/terminals/s1/changes/diff", params={"path": "a" * 4097}).status_code == 422


def test_an_unpaired_remote_device_is_refused_the_changes_routes(remote_ready, host, tmp_path):
    folder, base = _changes_repo(tmp_path)
    _changes_session(host, folder, base)

    assert phone().get("/api/terminals/s1/changes").status_code == 403
    assert phone().get("/api/terminals/s1/changes/diff", params={"path": "a.txt"}).status_code == 403


def test_a_paired_device_reads_the_changes(remote_ready, paired_credential, host, tmp_path):
    folder, base = _changes_repo(tmp_path)
    _changes_session(host, folder, base)

    assert phone(paired_credential[1]).get("/api/terminals/s1/changes").json()["available"] is True


def _unavailable(reason, base_short):
    return {"available": False, "reason": reason, "base_commit_short": base_short, "files": [], "truncated": False}


def test_changes_say_folder_missing_when_the_folder_is_gone(monkeypatch, host, tmp_path):
    monkeypatch.setattr(terminal_service, "_folder_missing", lambda folder: True)
    _changes_session(host, tmp_path / "gone", "a" * 40)

    assert local().get("/api/terminals/s1/changes").json() == _unavailable("folder_missing", "aaaaaaa")
    diff = local().get("/api/terminals/s1/changes/diff", params={"path": "a.txt"})
    assert diff.status_code == 200
    assert diff.json() == {"available": False, "reason": "folder_missing", "path": "a.txt", "binary": False,
                           "hunks": [], "truncated": False}


def test_changes_say_no_baseline_when_the_session_recorded_no_commit(host, tmp_path):
    folder, _ = _changes_repo(tmp_path)
    _changes_session(host, folder, None)

    assert local().get("/api/terminals/s1/changes").json() == _unavailable("no_baseline", None)
    assert local().get("/api/terminals/s1/changes/diff", params={"path": "a.txt"}).json()["reason"] == "no_baseline"


def test_changes_say_not_a_repository_for_a_plain_folder(host, tmp_path):
    plain = tmp_path / "plain"
    plain.mkdir()
    _changes_session(host, plain, "b" * 40)

    assert local().get("/api/terminals/s1/changes").json() == _unavailable("not_a_repository", "bbbbbbb")
    assert local().get("/api/terminals/s1/changes/diff", params={"path": "a.txt"}).json()["reason"] == "not_a_repository"


def test_changes_say_git_failed_when_the_baseline_is_not_in_the_repo(host, tmp_path):
    folder, _ = _changes_repo(tmp_path)
    _changes_session(host, folder, "c" * 40)

    assert local().get("/api/terminals/s1/changes").json() == _unavailable("git_failed", "ccccccc")
    assert local().get("/api/terminals/s1/changes/diff", params={"path": "a.txt"}).json()["reason"] == "git_failed"


def test_the_changes_logs_hold_no_path(host, tmp_path, logged):
    folder, base = _changes_repo(tmp_path)
    _changes_session(host, folder, base)

    local().get("/api/terminals/s1/changes")
    local().get("/api/terminals/s1/changes/diff", params={"path": "a.txt"})

    assert named(logged, "terminal.changes") and named(logged, "terminal.file_diff")
    text = json.dumps(logged)
    assert "a.txt" not in text and str(folder).replace("\\", "\\\\") not in text
