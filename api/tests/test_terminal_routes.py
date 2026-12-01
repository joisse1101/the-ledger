"""The /api/terminals HTTP routes and the `terminal_id` on /api/live, against a fake session host."""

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
from app.infra import process_tree
from app.core.worktrees import WorktreeFolder
from app.infra.git_worktree import GitWorktreeError
from app.infra.terminal_host_client import TerminalHostUnavailableError, TerminalSpawnFailedError
from app.repositories import claude_transcripts
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.device_store import Device
from app.services import device_service, settings_service, terminal_target_service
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
    ]

    assert statuses == [403, 403, 403, 403]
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
    assert "limit" in response.json()["detail"]
    assert len(host.started) == 4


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


def test_the_start_mode_defaults_to_new_and_continue_and_resume_pass_through(host):
    client = local()
    for body, expected in (({}, "new"), ({"mode": "continue"}, "continue"), ({"mode": "resume"}, "resume")):
        assert client.post("/api/terminals", json={"target_id": TARGET.id, **body}).status_code == 200
        assert host.started[-1]["mode"] == expected
    assert [s["resume_id"] for s in host.started] == [None, None, None]


def test_an_unknown_start_mode_is_refused_and_starts_nothing(host):
    response = local().post("/api/terminals", json={"target_id": TARGET.id, "mode": "fork"})

    assert response.status_code == 422
    assert host.started == []


def test_a_mode_does_not_let_a_path_through(host):
    body = {"target_id": TARGET.id, "mode": "resume", "path": "C:\\Windows"}

    assert local().post("/api/terminals", json=body).status_code == 422
    assert host.started == []


@pytest.mark.parametrize("mode", ["continue", "resume"])
def test_the_four_session_limit_applies_to_continue_and_resume(host, mode):
    client = local()
    for _ in range(4):
        assert client.post("/api/terminals", json={"target_id": TARGET.id}).status_code == 200

    response = client.post("/api/terminals", json={"target_id": TARGET.id, "mode": mode})

    assert response.status_code == 409
    assert "limit" in response.json()["detail"]
    assert len(host.started) == 4


def test_a_resumed_portal_session_shows_terminal_id_in_the_live_list(monkeypatch, host):
    # The portal session id differs from Claude's id (resume keeps the original one); the live entry's
    # pid sits below the portal session's pid.
    host.add_session("portal-9", pid=500)
    monkeypatch.setattr(process_tree, "parent_pids", lambda: {700: 650, 650: 500})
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


def test_two_registry_entries_for_one_session_give_one_live_item_linked_through_either_pid(monkeypatch, host):
    # The portal terminal continued a session another process still runs: one id, two registry files.
    host.add_session("portal-9", pid=500)
    monkeypatch.setattr(process_tree, "parent_pids", lambda: {700: 650, 650: 500})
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
    host.add_session("portal-1", pid=500)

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
    host.add_session("s1")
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


def test_a_portal_session_is_listed_once_while_it_runs(monkeypatch, host):
    host.add_session("portal-1")
    _use_live(monkeypatch, [_live_session("portal-1"), _live_session("own-terminal")])

    sessions = local().get("/api/terminals").json()["sessions"]

    assert [(r["id"], r["origin"]) for r in sessions] == [("portal-1", "portal"), ("own-terminal", "terminal")]
    assert sessions[0]["session_id"] == "portal-1"


def test_a_resumed_portal_session_is_listed_once_while_running_and_after_it_ends(monkeypatch, host):
    host.add_session("portal-9", pid=500)
    monkeypatch.setattr(process_tree, "parent_pids", lambda: {700: 650, 650: 500})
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

    response = local().post("/api/terminals", json=_new_worktree_body(project, mode="continue"))

    worktree = str(Path(project.path) / ".trees" / "stop-print")
    assert response.status_code == 200
    assert git.added == [(project.path, worktree, "fix/stop-print")]
    assert host.started[0]["target"]["path"] == worktree
    assert host.started[0]["target"]["guard_root"] == project.path
    assert host.started[0]["mode"] == "continue"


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
    for _ in range(4):
        host.add_session(f"busy-{_}")

    response = local().post("/api/terminals", json=_new_worktree_body(project))

    worktree = Path(project.path) / ".trees" / "stop-print"
    assert response.status_code == 409
    assert "limit" in response.json()["detail"]
    assert str(worktree) in response.json()["detail"]
    assert worktree.is_dir()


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
    assert "no longer exists" in response.json()["detail"]
    assert host.started == []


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
