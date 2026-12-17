"""The data endpoints (/api/live, /api/transcripts, ...) over throwaway ~/.claude fixtures."""

import json
import subprocess
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from log_events import events, named

from app.infra import banner
from app.infra.no_window import NO_WINDOW
from app.domain.project_init import InitBlock, InitCheck
from app.infra.repo_cli import OpenCounts
from app.repositories import claude_transcripts
from app.repositories.db import connection, history, paths, queries, scanner, snapshot
from app import main as app_main
from app import deps
from app.repositories.device_store import Device
from app.services import device_service, project_init_service, project_repo_service, session_service, settings_service
from app.domain.context import breakdown as context_breakdown, detail as context_detail, tail as context_tail
from app.domain.context.models import LiveContext
from app.repositories.claude_sessions import ClaudeSession
from app.domain.live_snapshot import LiveSnapshot
from app.domain.pending_decisions import PendingDecisions
from app.infra.remote_gateway import RemoteGateway


def _client():
    """A client the security middleware treats as the browser on this machine."""
    return TestClient(
        app_main.app,
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
        headers={"X-Requested-With": "ledger"},
    )


TOKEN = "s3cret-token-value_0123456789"
BEARER = {"Authorization": f"Bearer {TOKEN}"}


def _remote_client(*, token=True, csrf=True):
    """A phone on the LAN, by default carrying the access token (set `deps.access_token` to
    TOKEN first) and the custom header every non-GET request needs."""
    return TestClient(
        app_main.app,
        base_url="http://192.168.1.20:8501",
        client=("192.168.1.50", 5000),
        headers={**(BEARER if token else {}), **({"X-Requested-With": "ledger"} if csrf else {})},
    )


def _live_session(session_id="live-1", cwd="/h/alpha", pid=7):
    return ClaudeSession(
        pid=pid, session_id=session_id, cwd=cwd, name="n", status="busy", kind="interactive", entrypoint="cli",
        version="2", started_at=datetime(2024, 1, 1, 9), updated_at=datetime(2024, 1, 1, 10),
        status_updated_at=None, raw={}, project="alpha",
    )


def _use_live(monkeypatch, sessions=(), context=lambda session_id, cwd: None):
    monkeypatch.setattr(
        deps, "live", LiveSnapshot(load_sessions=lambda: list(sessions), live_context=context)
    )


def _add_session(root, write_transcript, session_id, cwd, *, branch="main", version="1.0", text="hello",
                 ts="2024-01-01T10:00:00Z"):
    folder = paths.sanitize_project_path(cwd)
    write_transcript(
        root / "projects" / folder / f"{session_id}.jsonl",
        [
            {"type": "user", "timestamp": ts, "cwd": cwd, "version": version, "gitBranch": branch,
             "sessionId": session_id, "message": {"content": text}},
        ],
    )


@pytest.fixture
def seeded(isolated_db, write_config, write_transcript):
    write_config(isolated_db / "claude.json", {})
    _add_session(isolated_db, write_transcript, "aaa-1", "/h/alpha", branch="main", text="fix the a.b thing",
                 ts="2024-01-01T10:00:00Z")
    _add_session(isolated_db, write_transcript, "bbb-2", "/h/alpha", branch="dev", text="axb is different",
                 ts="2024-01-02T10:00:00Z")
    _add_session(isolated_db, write_transcript, "ccc-3", "/h/beta", branch="main", version="2.0", text="third",
                 ts="2024-01-03T10:00:00Z")
    snapshot.refresh()
    return isolated_db


@pytest.fixture
def api(seeded, monkeypatch):
    _use_live(monkeypatch)
    return _client()


def _ids(response):
    return [item["session_id"] for item in response.json()["items"]]


# ---------------------------------------------------------------- /api/live


def test_live_lists_sessions_with_context(isolated_db, monkeypatch):
    _use_live(
        monkeypatch,
        [_live_session()],
        context=lambda session_id, cwd: LiveContext(394_000, 2_100, [390_000, 394_000]),
    )
    body = _client().get("/api/live").json()
    assert [s["session_id"] for s in body["sessions"]] == ["live-1"]
    assert body["sessions"][0]["context"]["label"].startswith("394k ▲ +2.1k ")
    assert "cwd" not in body["sessions"][0]
    assert body["sessions"][0]["pending_decision"] is None


def test_live_with_nothing_running_is_an_empty_list(isolated_db, monkeypatch):
    _use_live(monkeypatch)
    assert _client().get("/api/live").json() == {"sessions": []}


def test_live_reflects_a_pending_decision(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    prompt_id = store.register("live-1", "Bash", {"command": "ls"})

    body = _client().get("/api/live").json()

    assert body["sessions"][0]["pending_decision"] == {
        "id": prompt_id, "tool_name": "Bash", "tool_input": {"command": "ls"},
    }


def test_a_pending_prompt_makes_the_session_need_you(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    assert _client().get("/api/live").json()["sessions"][0]["status"] == "working"
    store.register("live-1", "Bash", {"command": "ls"})
    item = _client().get("/api/live").json()["sessions"][0]
    assert (item["status"], item["status_label"], item["quiet_minutes"]) == ("needs-you", "Needs permission", None)
    store.register("live-2", "AskUserQuestion", {})
    _use_live(monkeypatch, [_live_session("live-2", pid=8)])
    assert _client().get("/api/live").json()["sessions"][0]["status_label"] == "Has a question"


def test_live_shows_the_oldest_prompt_first(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    first = store.register("live-1", "Bash", {"command": "first"})
    store.register("live-1", "Bash", {"command": "second"})

    assert _client().get("/api/live").json()["sessions"][0]["pending_decision"]["id"] == first


def test_live_hides_prompts_from_another_device_unless_remote_mode_is_on(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    _use_live(monkeypatch, [_live_session("live-1")])
    prompt_id = store.register("live-1", "Bash", {"command": "ls"})

    off = _remote_client().get("/api/live").json()
    assert off["sessions"][0]["pending_decision"] is None
    assert _client().get("/api/live").json()["sessions"][0]["pending_decision"]["id"] == prompt_id

    store.set_remote_mode(True, 8 * 3600)
    on = _remote_client().get("/api/live").json()
    assert on["sessions"][0]["pending_decision"]["id"] == prompt_id


def test_live_drops_a_prompt_once_its_transcript_moved_on(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    later = datetime.now(timezone.utc) + timedelta(seconds=30)
    monkeypatch.setattr(
        deps, "live",
        LiveSnapshot(load_sessions=lambda: [_live_session("live-1")], latest_activity=lambda sid, cwd: later),
    )
    store.register("live-1", "Bash", {"command": "ls"})

    assert _client().get("/api/live").json()["sessions"][0]["pending_decision"] is None
    assert store.for_session("live-1") == []


# ---------------------------------------------------------------- POST /api/sessions/{id}/decisions

QUESTION_INPUT = {
    "questions": [
        {"question": "Which db?", "options": [{"label": "sqlite"}, {"label": "postgres"}], "multiSelect": False},
        {"question": "Which extras?", "options": [{"label": "auth"}, {"label": "logs"}], "multiSelect": True},
    ]
}


def _start_hook(store, tool_name="Bash", tool_input=None, session_id="live-1"):
    """The relay hook's request, on its own thread (it blocks until the prompt resolves).

    Returns `(thread, result, prompt)` once the prompt is registered; result["response"] is
    filled in when the request returns.
    """
    result = {}

    def run():
        result["response"] = _client().post(
            f"/api/sessions/{session_id}/decisions",
            json={"tool_name": tool_name, "tool_input": tool_input or {"command": "ls"}},
        )

    thread = threading.Thread(target=run)
    thread.start()
    deadline = time.monotonic() + 5
    while not store.for_session(session_id):
        assert time.monotonic() < deadline, "the hook's request never registered a prompt"
        time.sleep(0.01)
    return thread, result, store.for_session(session_id)[0]


def _answer(session_id, prompt_id, body, client=None):
    return (client or _client()).post(f"/api/sessions/{session_id}/decisions/{prompt_id}/answer", json=body)


def test_decisions_answered_returns_the_answer_to_the_hook(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_hook(store)
    assert prompt["tool_name"] == "Bash" and prompt["tool_input"] == {"command": "ls"}

    assert _answer("live-1", prompt["id"], {"decision": "allow"}).status_code == 200
    thread.join(5)

    assert result["response"].status_code == 200
    assert result["response"].json() == {"decision": "allow"}
    assert store.for_session("live-1") == []


def test_decisions_cleared_without_an_answer_returns_no_decision(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    thread, result, prompt = _start_hook(store)

    store.clear("live-1", prompt["id"])
    thread.join(5)

    assert result["response"].status_code == 200
    assert result["response"].json() == {"decision": None}


def test_decisions_wait_elapsing_returns_no_decision(isolated_db, monkeypatch):
    store = PendingDecisions(max_age=0.2)
    monkeypatch.setattr(deps, "decisions", store)

    response = _client().post(
        "/api/sessions/live-1/decisions", json={"tool_name": "Bash", "tool_input": {"command": "ls"}}
    )

    assert response.status_code == 200
    assert response.json() == {"decision": None}
    assert store.for_session("live-1") == []


def test_decisions_are_only_registered_by_a_local_request(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)

    response = _remote_client().post(
        "/api/sessions/live-1/decisions", json={"tool_name": "Bash", "tool_input": {"command": "ls"}}
    )

    assert response.status_code == 403
    assert store.for_session("live-1") == []


def _start_portal_hook(store, session_id="live-1", tool_name="Bash"):
    """Like _start_hook, but the prompt is a portal prompt (`portal: true`)."""
    result = {}

    def run():
        result["response"] = _client().post(
            f"/api/sessions/{session_id}/decisions",
            json={"tool_name": tool_name, "tool_input": {"command": "ls"}, "portal": True},
        )

    thread = threading.Thread(target=run)
    thread.start()
    deadline = time.monotonic() + 5
    while not store.for_session(session_id):
        assert time.monotonic() < deadline, "the portal request never registered a prompt"
        time.sleep(0.01)
    return thread, result, store.for_session(session_id)[0]


def test_a_portal_prompt_waits_past_the_max_age_and_can_still_be_answered(isolated_db, monkeypatch):
    store = PendingDecisions(max_age=0.2)
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_portal_hook(store)

    time.sleep(0.6)  # three times the max age: a relayed prompt would be gone by now

    assert [p["id"] for p in store.for_session("live-1")] == [prompt["id"]]
    assert _answer("live-1", prompt["id"], {"decision": "allow"}).status_code == 200
    thread.join(5)
    assert result["response"].json() == {"decision": "allow"}


def test_a_relayed_prompt_still_expires_after_the_max_age(isolated_db, monkeypatch):
    store = PendingDecisions(max_age=0.2)
    monkeypatch.setattr(deps, "decisions", store)

    response = _client().post(
        "/api/sessions/live-1/decisions",
        json={"tool_name": "Bash", "tool_input": {"command": "ls"}, "portal": False},
    )

    assert response.json() == {"decision": None}
    assert store.for_session("live-1") == []


def test_a_portal_prompt_is_auto_approved_when_the_session_has_it_on(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    store.set_auto_approve("live-1", True)

    response = _client().post(
        "/api/sessions/live-1/decisions",
        json={"tool_name": "Read", "tool_input": {"file_path": "a.txt"}, "portal": True},
    )

    assert response.json() == {"decision": "allow"}
    assert store.for_session("live-1") == []


def test_a_phone_cannot_answer_a_portal_prompt_while_remote_mode_is_off(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_portal_hook(store)

    refused = _answer("live-1", prompt["id"], {"decision": "allow"}, client=_remote_client())

    assert refused.status_code == 403
    assert [p["id"] for p in store.for_session("live-1")] == [prompt["id"]]
    store.clear("live-1", prompt["id"])
    thread.join(5)


def test_a_portal_prompt_is_withdrawn_when_the_hosts_request_disconnects(isolated_db, monkeypatch):
    import asyncio

    from app.routers import decisions as decisions_router
    from app.schemas.decisions import DecisionRequest

    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(decisions_router, "DISCONNECT_POLL_SECONDS", 0.01)

    class _Request:
        client = type("Client", (), {"host": "127.0.0.1"})()
        headers: dict = {}
        disconnected = False

        async def is_disconnected(self):
            return self.disconnected

    request = _Request()
    body = DecisionRequest(tool_name="Bash", tool_input={"command": "ls"}, portal=True)

    async def run():
        task = asyncio.create_task(decisions_router.post_decision("live-1", body, request))
        await asyncio.sleep(0.05)
        assert store.peek("live-1") is not None  # held while the host is connected
        request.disconnected = True  # Stop / end / process death
        return await asyncio.wait_for(task, 2)

    assert asyncio.run(run()) == {"decision": None}
    assert store.peek("live-1") is None


def test_meta_offers_auto_approve_while_the_session_host_runs_a_session(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "access_token", TOKEN)
    deps.terminal_host.add_session("t-1", status="running")

    assert _client().get("/api/meta").json()["relay_hook_seen"] is True


def test_meta_does_not_count_an_exited_host_session(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "access_token", TOKEN)
    deps.terminal_host.add_session("t-1", status="exited")

    assert _client().get("/api/meta").json()["relay_hook_seen"] is False


def test_meta_offers_auto_approve_after_a_portal_prompt_registered(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    store.register("live-1", "Bash", {}, portal=True)

    assert _client().get("/api/meta").json()["relay_hook_seen"] is True


# ---------------------------------------------------------------- auto-approve: POST /api/sessions/{id}/auto-approve


def test_live_rows_carry_the_auto_approve_state(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1"), _live_session("live-2")])
    store.set_auto_approve("live-1", True)
    store.register("live-1", "Edit", {})
    store.approve_pending("live-1")

    rows = {s["session_id"]: s for s in _client().get("/api/live").json()["sessions"]}

    assert rows["live-1"]["auto_approve"] is True
    assert rows["live-1"]["last_auto_approved"]["tool_name"] == "Edit"
    assert rows["live-2"]["auto_approve"] is False
    assert rows["live-2"]["last_auto_approved"] is None


def test_live_rows_name_the_device_that_switched_auto_approve_on(isolated_db, monkeypatch, tmp_path):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setenv("LEDGER_DEVICES_PATH", str(tmp_path / "devices.json"))
    monkeypatch.setattr(device_service, "_stores", {})
    device_service._store().save(Device("dev-1", "Pixel", {}, 1.0, 1.0))
    _use_live(
        monkeypatch,
        [_live_session("by-device"), _live_session("by-pc"), _live_session("by-revoked"), _live_session("off")],
    )
    store.set_remote_mode(True, 3600)
    store.set_auto_approve("by-device", True, "dev-1")
    store.set_auto_approve("by-pc", True)
    store.set_auto_approve("by-revoked", True, "dev-gone")  # its device was unpaired without the listener

    rows = {s["session_id"]: s for s in _client().get("/api/live").json()["sessions"]}

    assert rows["by-device"]["auto_approve_by"] == "Pixel"
    assert rows["by-pc"]["auto_approve"] is True and rows["by-pc"]["auto_approve_by"] is None
    assert rows["by-revoked"]["auto_approve_by"] is None
    assert rows["off"]["auto_approve"] is False and rows["off"]["auto_approve_by"] is None


def test_live_rows_show_auto_approve_to_another_device(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    _use_live(monkeypatch, [_live_session("live-1")])
    store.set_auto_approve("live-1", True)

    assert _remote_client().get("/api/live").json()["sessions"][0]["auto_approve"] is True


def test_live_drops_auto_approve_for_a_session_that_left(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch)
    store.set_auto_approve("live-1", True)

    _client().get("/api/live")

    assert store.auto_approve_enabled("live-1") is False


def test_auto_approve_route_switches_it_for_a_local_request(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    prompt_id = store.register("live-1", "Edit", {})

    on = _client().post("/api/sessions/live-1/auto-approve", json={"enabled": True})
    assert on.status_code == 200
    assert on.json() == {"auto_approve": True}
    assert store.get("live-1", prompt_id) is None  # the pending prompt was approved

    off = _client().post("/api/sessions/live-1/auto-approve", json={"enabled": False})
    assert off.json() == {"auto_approve": False}


def test_auto_approve_cannot_be_switched_from_another_device(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    _use_live(monkeypatch, [_live_session("live-1")])

    response = _remote_client().post("/api/sessions/live-1/auto-approve", json={"enabled": True})

    assert response.status_code == 403
    assert store.auto_approve_enabled("live-1") is False


def test_auto_approve_for_an_unknown_session_is_404(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    _use_live(monkeypatch)

    response = _client().post("/api/sessions/nope/auto-approve", json={"enabled": True})

    assert response.status_code == 404


def _prompt_events(logged):
    return [
        item for item in events(logged)
        if item[0] and item[0].startswith(("prompt.", "auto_approve."))
    ]


def test_auto_approve_route_logs_each_switch_once_with_the_session_and_the_new_state(isolated_db, monkeypatch, logged):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    _use_live(monkeypatch, [_live_session("live-1")])

    _client().post("/api/sessions/live-1/auto-approve", json={"enabled": True})
    _client().post("/api/sessions/live-1/auto-approve", json={"enabled": False})

    assert _prompt_events(logged) == [
        ("auto_approve.set", "INFO", {"session": "live-1", "enabled": True}),
        ("auto_approve.set", "INFO", {"session": "live-1", "enabled": False}),
    ]


def test_switching_auto_approve_on_logs_each_approved_prompt_with_its_tool_and_never_its_input(
    isolated_db, monkeypatch, logged
):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    store.register("live-1", "Edit", {"file_path": "mock-distinctive-path.txt", "new_string": "mock-distinctive-body"})

    _client().post("/api/sessions/live-1/auto-approve", json={"enabled": True})

    assert _prompt_events(logged) == [
        ("auto_approve.set", "INFO", {"session": "live-1", "enabled": True}),
        ("prompt.auto_approved", "INFO", {"session": "live-1", "tool": "Edit"}),
    ]
    assert "mock-distinctive" not in json.dumps(logged)


def test_a_refused_auto_approve_switch_logs_no_event(isolated_db, monkeypatch, logged):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "access_token", TOKEN)
    _use_live(monkeypatch, [_live_session("live-1")])

    _remote_client().post("/api/sessions/live-1/auto-approve", json={"enabled": True})  # 403: Remote mode is off
    _client().post("/api/sessions/nope/auto-approve", json={"enabled": True})  # 404: not live

    assert _prompt_events(logged) == []


def test_meta_reports_when_the_relay_hook_has_been_seen(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)

    assert _client().get("/api/meta").json()["relay_hook_seen"] is False
    store.register("live-1", "Bash", {"command": "ls"})

    assert _client().get("/api/meta").json()["relay_hook_seen"] is True
    assert _remote_client().get("/api/meta").json()["relay_hook_seen"] is True


# ---------------------------------------------------------------- GET /api/sessions/{id}/pending-decision


def test_pending_decision_endpoint_reports_none(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    assert _client().get("/api/sessions/live-1/pending-decision").json() == {"pending_decision": None}


def test_pending_decision_endpoint_reports_the_oldest_prompt(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    first = store.register("live-1", "Edit", {"file": "a.py"})
    store.register("live-1", "Edit", {"file": "b.py"})

    body = _client().get("/api/sessions/live-1/pending-decision").json()

    assert body == {"pending_decision": {"id": first, "tool_name": "Edit", "tool_input": {"file": "a.py"}}}


def test_pending_decision_endpoint_follows_the_visibility_rule(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    prompt_id = store.register("live-1", "Bash", {"command": "ls"})

    # Local: always visible. Another device: only while Remote mode is on.
    assert _client().get("/api/sessions/live-1/pending-decision").json()["pending_decision"]["id"] == prompt_id
    assert _remote_client().get("/api/sessions/live-1/pending-decision").json() == {"pending_decision": None}
    store.set_remote_mode(True, 8 * 3600)
    assert _remote_client().get("/api/sessions/live-1/pending-decision").json()["pending_decision"]["id"] == prompt_id


# ---------------------------------------------------------------- POST /api/sessions/{id}/decisions/{prompt_id}/answer


@pytest.mark.parametrize(
    "tool_name, tool_input, body, expected",
    [
        ("Bash", {"command": "ls"}, {"decision": "allow"}, {"decision": "allow"}),
        ("Bash", {"command": "rm"}, {"decision": "deny"}, {"decision": "deny", "reason": None}),
        ("Bash", {"command": "rm"}, {"decision": "deny", "reason": "  "}, {"decision": "deny", "reason": None}),
        ("Bash", {"command": "rm"}, {"decision": "deny", "reason": "not now"},
         {"decision": "deny", "reason": "not now"}),
        # an option label, free text ("Other") and a multi-select array, all as sent
        ("AskUserQuestion", QUESTION_INPUT,
         {"decision": "answer", "answers": {"Which db?": "postgres", "Which extras?": ["auth", "logs"]}},
         {"decision": "answer", "answers": {"Which db?": "postgres", "Which extras?": ["auth", "logs"]}}),
        ("AskUserQuestion", QUESTION_INPUT,
         {"decision": "answer", "answers": {"Which db?": "duckdb, actually", "Which extras?": "metrics"}},
         {"decision": "answer", "answers": {"Which db?": "duckdb, actually", "Which extras?": "metrics"}}),
    ],
    ids=["allow", "deny", "deny-blank-reason", "deny-reason", "question-label-and-multi", "question-free-text"],
)
def test_answer_resolves_the_hook_with_each_shape(isolated_db, monkeypatch, tool_name, tool_input, body, expected):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_hook(store, tool_name, tool_input)

    response = _answer("live-1", prompt["id"], body)
    thread.join(5)

    assert response.status_code == 200
    assert response.json() == {"answered": prompt["id"]}
    assert result["response"].json() == expected


@pytest.mark.parametrize(
    "tool_name, tool_input, body, kind",
    [
        ("Bash", {"command": "ls"}, {"decision": "allow"}, "allow"),
        ("Bash", {"command": "rm"}, {"decision": "deny", "reason": "not now"}, "deny"),
        ("AskUserQuestion", QUESTION_INPUT, {"decision": "answer", "answers": {"Which db?": "sqlite", "Which extras?": "auth"}}, "answer"),
    ],
    ids=["allow", "deny", "answer"],
)
def test_answer_logs_one_event_with_the_session_the_prompt_and_the_decision_kind(
    isolated_db, monkeypatch, logged, tool_name, tool_input, body, kind
):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    prompt_id = store.register("live-1", tool_name, tool_input)

    assert _answer("live-1", prompt_id, body).status_code == 200

    assert _prompt_events(logged) == [
        ("prompt.answer", "INFO", {"session": "live-1", "prompt": prompt_id, "decision": kind})
    ]


def test_answer_logs_neither_the_typed_reason_nor_the_answers_nor_the_tool_input(isolated_db, monkeypatch, logged):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    denied = store.register("live-1", "Bash", {"command": "mock-distinctive-command"})
    asked = store.register(
        "live-1", "AskUserQuestion",
        {"questions": [{"question": "mock-distinctive-question?", "options": [{"label": "a"}], "multiSelect": False}]},
    )

    _answer("live-1", denied, {"decision": "deny", "reason": "mock-distinctive-reason"})
    _answer("live-1", asked, {"decision": "answer", "answers": {"mock-distinctive-question?": "mock-distinctive-answer"}})

    assert [item[0] for item in _prompt_events(logged)] == ["prompt.answer", "prompt.answer"]
    assert "mock-distinctive" not in json.dumps(logged)


def test_a_refused_answer_logs_no_prompt_answer_event(isolated_db, monkeypatch, logged):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    ask_prompt = store.register("live-1", "AskUserQuestion", QUESTION_INPUT)
    bash_prompt = store.register("live-1", "Bash", {"command": "ls"})

    assert _answer("live-1", "deadbeef", {"decision": "allow"}).status_code == 409  # unknown prompt
    assert _answer("live-1", ask_prompt, {"decision": "allow"}).status_code == 422  # wrong shape
    assert _answer("live-1", bash_prompt, {"decision": "allow"}, client=_remote_client()).status_code == 403  # Remote mode off

    assert _prompt_events(logged) == []


@pytest.mark.parametrize(
    "tool_name, tool_input, body",
    [
        ("Bash", {"command": "ls"}, {"decision": "answer", "answers": {"x": "y"}}),
        ("AskUserQuestion", QUESTION_INPUT, {"decision": "allow"}),
        ("AskUserQuestion", QUESTION_INPUT, {"decision": "deny"}),
        ("AskUserQuestion", QUESTION_INPUT, {"decision": "answer"}),
        # a question that was never asked / one left unanswered
        ("AskUserQuestion", QUESTION_INPUT,
         {"decision": "answer", "answers": {"Which db?": "sqlite", "Which extras?": "auth", "Nope?": "x"}}),
        ("AskUserQuestion", QUESTION_INPUT, {"decision": "answer", "answers": {"Which db?": "sqlite"}}),
        # an array for a single-select question
        ("AskUserQuestion", QUESTION_INPUT,
         {"decision": "answer", "answers": {"Which db?": ["sqlite"], "Which extras?": ["auth"]}}),
        # blank text, blank/empty selections
        ("AskUserQuestion", QUESTION_INPUT,
         {"decision": "answer", "answers": {"Which db?": "  ", "Which extras?": ["auth"]}}),
        ("AskUserQuestion", QUESTION_INPUT,
         {"decision": "answer", "answers": {"Which db?": "sqlite", "Which extras?": []}}),
        ("AskUserQuestion", QUESTION_INPUT,
         {"decision": "answer", "answers": {"Which db?": "sqlite", "Which extras?": [" "]}}),
        # a prompt that carries no questions at all
        ("AskUserQuestion", {}, {"decision": "answer", "answers": {"Which db?": "sqlite"}}),
    ],
    ids=["answer-to-permission", "allow-a-question", "deny-a-question", "no-answers", "unknown-question",
         "missing-question", "list-for-single-select", "blank-text", "empty-list", "blank-list-item", "no-questions"],
)
def test_an_answer_that_does_not_fit_the_prompt_is_422_and_leaves_it_pending(
    isolated_db, monkeypatch, tool_name, tool_input, body
):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    prompt_id = store.register("live-1", tool_name, tool_input)

    response = _answer("live-1", prompt_id, body)

    assert response.status_code == 422
    assert [p["id"] for p in store.for_session("live-1")] == [prompt_id]


def test_answer_is_409_when_the_prompt_is_gone(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    assert _answer("live-1", "deadbeef", {"decision": "allow"}).status_code == 409


def test_answer_is_409_for_an_already_answered_prompt(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    prompt_id = store.register("live-1", "Bash", {"command": "ls"})

    assert _answer("live-1", prompt_id, {"decision": "allow"}).status_code == 200
    assert _answer("live-1", prompt_id, {"decision": "deny"}).status_code == 409


def test_answer_is_409_when_the_session_moved_on_in_the_terminal(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    later = datetime.now(timezone.utc) + timedelta(seconds=30)
    monkeypatch.setattr(
        deps, "live",
        LiveSnapshot(load_sessions=lambda: [_live_session("live-1")], latest_activity=lambda sid, cwd: later),
    )
    prompt_id = store.register("live-1", "Bash", {"command": "ls"})

    assert _answer("live-1", prompt_id, {"decision": "allow"}).status_code == 409


def test_answer_names_its_own_prompt_when_two_are_open(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    first = store.register("live-1", "Bash", {"command": "one"})
    second = store.register("live-1", "Bash", {"command": "two"})

    assert _answer("live-1", second, {"decision": "allow"}).status_code == 200
    assert [p["id"] for p in store.for_session("live-1")] == [first]


def test_answer_from_another_device_needs_remote_mode(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    prompt_id = store.register("live-1", "Bash", {"command": "ls"})
    body = {"decision": "allow"}

    off = _answer("live-1", prompt_id, body, client=_remote_client())
    assert off.status_code == 403
    assert [p["id"] for p in store.for_session("live-1")] == [prompt_id]

    store.set_remote_mode(True, 8 * 3600)
    on = _answer("live-1", prompt_id, body, client=_remote_client())
    assert on.status_code == 200
    assert store.for_session("live-1") == []


def test_answer_from_another_device_still_needs_the_token_and_csrf_header(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    store.set_remote_mode(True, 8 * 3600)
    prompt_id = store.register("live-1", "Bash", {"command": "ls"})
    url = f"/api/sessions/live-1/decisions/{prompt_id}/answer"

    no_token = _remote_client(token=False)
    no_header = _remote_client(csrf=False)
    assert no_token.post(url, json={"decision": "allow"}).status_code == 401
    assert no_header.post(url, json={"decision": "allow"}).status_code == 403
    assert [p["id"] for p in store.for_session("live-1")] == [prompt_id]


# ---------------------------------------------------------------- Remote mode: GET /api/meta + POST /api/remote-mode

OFF_STATE = {"state": "off", "step": None, "reason": None}


class _EverythingUp:
    """A System where Docker, the web interface and the gateway are all already running."""

    def __init__(self):
        self.calls = []

    def docker_installed(self): return True
    def docker_ready(self): return True
    def start_docker_desktop(self): self.calls.append("start_docker")
    def frontend_up(self): return True
    def start_frontend(self): return "frontend"
    def stop_frontend(self, handle): self.calls.append("stop_frontend")
    def compose_up(self): self.calls.append("compose_up"); return True
    def compose_down(self): self.calls.append("compose_down"); return True
    def gateway_container_exists(self): return True
    def gateway_up(self): return True
    def sleep(self, seconds): pass


def _use_remote(monkeypatch, store, system=None, lifetime_seconds=lambda: 8 * 3600.0):
    """Remote mode wired to `store` with a synchronous worker, so a toggle is done by the time it returns.
    `lifetime_seconds` stands in for the saved duration the entry points pass to `deps.make_remote`."""
    system = system or _EverythingUp()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", None)  # restored afterwards; the gateway's hooks set it
    gateway = RemoteGateway(
        system,
        on_start=deps.issue_token,
        on_ready=lambda lifetime: store.set_remote_mode(True, lifetime),
        on_off=deps.end_remote_session,
        lifetime_seconds=lifetime_seconds,
        spawn=lambda work: work(),
        schedule=lambda delay, work: type("Handle", (), {"cancel": lambda self: None})(),
    )
    monkeypatch.setattr(deps, "remote", gateway)
    return gateway, system


def _hours_until(expires_at):
    return (datetime.fromisoformat(expires_at) - datetime.now(timezone.utc)).total_seconds() / 3600


def test_remote_mode_lasts_the_saved_duration_and_a_later_save_leaves_it_alone(
    isolated_db, isolated_settings, monkeypatch
):
    _use_remote(monkeypatch, PendingDecisions(), lifetime_seconds=settings_service.get_remote_mode_seconds)
    client = _client()

    settings_service.save_settings(None, None, None, None, 2)
    on = client.post("/api/remote-mode", json={"enabled": True})
    expires_at = client.get("/api/meta").json()["remote_mode"]["expires_at"]

    assert on.json()["expires_at"] == expires_at
    assert _hours_until(expires_at) == pytest.approx(2, abs=0.01)

    settings_service.save_settings(None, None, None, None, 5)

    assert client.get("/api/meta").json()["remote_mode"]["expires_at"] == expires_at


def test_meta_reports_remote_mode_off_by_default(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "remote", None)
    assert _client().get("/api/meta").json()["remote_mode"] == {"enabled": False, "expires_at": None, **OFF_STATE}


def test_a_local_request_switches_remote_mode_without_a_token(isolated_db, monkeypatch):
    _use_remote(monkeypatch, PendingDecisions())
    client = _client()

    on = client.post("/api/remote-mode", json={"enabled": True})
    assert on.status_code == 200
    assert on.json()["enabled"] is True and on.json()["expires_at"]
    assert on.json()["state"] == "ready"
    assert client.get("/api/meta").json()["remote_mode"] == on.json()

    off = client.post("/api/remote-mode", json={"enabled": False})
    assert off.json() == {"enabled": False, "expires_at": None, **OFF_STATE}
    assert client.get("/api/meta").json()["remote_mode"] == off.json()


def test_turning_remote_mode_on_starts_the_gateway_and_off_closes_it(isolated_db, monkeypatch):
    _, system = _use_remote(monkeypatch, PendingDecisions())
    client = _client()
    client.post("/api/remote-mode", json={"enabled": True})
    assert system.calls == ["compose_up"]
    client.post("/api/remote-mode", json={"enabled": False})
    assert system.calls[-1] == "compose_down"


def test_remote_mode_is_not_on_while_it_is_still_starting(isolated_db, monkeypatch):
    store = PendingDecisions()
    gateway, _ = _use_remote(monkeypatch, store)
    monkeypatch.setattr(gateway, "_spawn", lambda work: None)  # the worker never gets to run

    body = _client().post("/api/remote-mode", json={"enabled": True}).json()

    assert body["state"] == "starting" and body["step"] == "docker"
    assert body["enabled"] is False and body["expires_at"] is None
    assert store.remote_mode_enabled() is False


def test_a_local_switch_is_unavailable_before_the_gateway_exists(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "remote", None)
    assert _client().post("/api/remote-mode", json={"enabled": True}).status_code == 503


def test_a_remote_request_with_a_valid_token_cannot_switch_remote_mode(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    remote = _remote_client()

    assert remote.post("/api/remote-mode", json={"enabled": True}).status_code == 403
    assert store.remote_mode()["enabled"] is False

    store.set_remote_mode(True, 8 * 3600)
    assert remote.post("/api/remote-mode", json={"enabled": False}).status_code == 403
    assert store.remote_mode()["enabled"] is True


def _remote_events(logged):
    return [item for item in events(logged) if item[0] and item[0].startswith("remote.")]


def test_switching_remote_mode_logs_one_event_each_way_with_the_request_id(isolated_db, monkeypatch, logged):
    _use_remote(monkeypatch, PendingDecisions())
    client = _client()

    client.post("/api/remote-mode", json={"enabled": True})
    client.post("/api/remote-mode", json={"enabled": False})

    assert _remote_events(logged) == [("remote.enable", "INFO", {}), ("remote.disable", "INFO", {})]
    for line in named(logged, "remote.enable") + named(logged, "remote.disable"):
        assert len(line["trace_id"]) == 32


def test_switching_remote_mode_on_never_logs_the_access_token(isolated_db, monkeypatch, logged):
    _use_remote(monkeypatch, PendingDecisions())

    _client().post("/api/remote-mode", json={"enabled": True})

    assert deps.access_token
    assert deps.access_token not in json.dumps(logged)


def test_an_unavailable_or_refused_switch_logs_no_remote_event(isolated_db, monkeypatch, logged):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "remote", None)
    assert _client().post("/api/remote-mode", json={"enabled": True}).status_code == 503

    monkeypatch.setattr(deps, "access_token", TOKEN)
    assert _remote_client().post("/api/remote-mode", json={"enabled": True}).status_code == 403

    assert _remote_events(logged) == []


def test_a_remote_request_without_the_token_cannot_switch_remote_mode(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    client = _remote_client(token=False)

    assert client.post("/api/remote-mode", json={"enabled": True}).status_code == 401
    assert store.remote_mode()["enabled"] is False


def test_meta_shows_another_device_the_remote_mode_state(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    store.set_remote_mode(True, 8 * 3600)

    meta = _remote_client().get("/api/meta").json()

    assert meta["is_local"] is False
    assert meta["remote_mode"] == {**store.remote_mode(), **OFF_STATE} and meta["remote_mode"]["enabled"] is True


# ---------------------------------------------------------------- POST /api/sessions/{id}/open-repo


def test_open_repo_invokes_the_script_with_the_registry_cwd(isolated_db, monkeypatch):
    _use_live(monkeypatch, [_live_session("live-1", cwd="/h/alpha")])
    calls = []
    monkeypatch.setattr(subprocess, "run", lambda *args, **kwargs: calls.append((args, kwargs)))

    response = _client().post("/api/sessions/live-1/open-repo")

    assert response.status_code == 200
    assert response.json() == {"opened": "live-1"}
    assert len(calls) == 1
    (command,), kwargs = calls[0]
    assert command[0] == "powershell.exe"
    assert command[-2] == str(session_service.OPEN_REPO_SCRIPT)
    assert command[-1] == "claudecode://open?path=%2Fh%2Falpha"
    assert kwargs == {"check": False, "creationflags": NO_WINDOW}
    assert NO_WINDOW == getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _area_events(logged, prefix):
    return [item for item in events(logged) if item[0] and item[0].startswith(prefix)]


def test_open_repo_logs_one_event_with_the_session_and_not_the_folder(isolated_db, monkeypatch, logged):
    _use_live(monkeypatch, [_live_session("live-1", cwd="/h/alpha")])
    monkeypatch.setattr(subprocess, "run", lambda *args, **kwargs: None)

    _client().post("/api/sessions/live-1/open-repo")

    assert _area_events(logged, "session.") == [("session.open_repo", "INFO", {"session": "live-1", "result": "ok"})]
    assert "/h/alpha" not in json.dumps(logged)


def test_a_refused_open_repo_logs_no_event(isolated_db, monkeypatch, logged):
    _use_live(monkeypatch)
    monkeypatch.setattr(subprocess, "run", lambda *args, **kwargs: None)

    _client().post("/api/sessions/nope-1/open-repo")

    assert _area_events(logged, "session.") == []


def test_open_repo_is_404_for_an_unknown_or_not_live_session(isolated_db, monkeypatch):
    _use_live(monkeypatch)
    calls = []
    monkeypatch.setattr(subprocess, "run", lambda *args, **kwargs: calls.append((args, kwargs)))

    response = _client().post("/api/sessions/nope-1/open-repo")

    assert response.status_code == 404
    assert calls == []


# ---------------------------------------------------------------- /api/transcripts


def test_transcripts_default_order_is_newest_updated_first_with_iso_dates(api):
    response = api.get("/api/transcripts")
    assert response.status_code == 200
    assert _ids(response) == ["ccc-3", "bbb-2", "aaa-1"]
    assert response.json()["items"][0]["updated_at"].startswith("2024-01-03T10:00:00")
    assert response.json()["total"] == 3


def test_transcripts_item_carries_cost_source_and_related_fields(api):
    item = api.get("/api/transcripts").json()["items"][0]
    # No assistant turns and no cost-state line in the seeded fixture -> the fallback estimate.
    assert item["cost_source"] == "estimated"
    assert item["unpriced_models"] == []
    assert item["cost_state_flagged"] is False


def test_transcripts_filters_combine(api):
    assert _ids(api.get("/api/transcripts", params={"project": "alpha", "branch": "main"})) == ["aaa-1"]
    both = api.get("/api/transcripts", params={"project": ["alpha", "beta"], "branch": "main"})
    assert _ids(both) == ["ccc-3", "aaa-1"]
    assert _ids(api.get("/api/transcripts", params={"version": "2.0"})) == ["ccc-3"]


def test_transcripts_search_is_literal(api):
    assert _ids(api.get("/api/transcripts", params={"q": "a.b"})) == ["aaa-1"]


def test_transcripts_total_reflects_matches_not_the_page(api):
    body = api.get("/api/transcripts", params={"project": "alpha", "limit": 1}).json()
    assert len(body["items"]) == 1
    assert body["total"] == 2
    second = api.get("/api/transcripts", params={"project": "alpha", "limit": 1, "offset": 1}).json()
    assert second["items"][0]["session_id"] != body["items"][0]["session_id"]


def test_transcripts_options_cover_the_unfiltered_list(api):
    body = api.get("/api/transcripts", params={"project": "beta"}).json()
    assert body["options"] == {
        "projects": ["alpha", "beta"],
        "versions": ["1.0", "2.0"],
        "branches": ["dev", "main"],
        "worktrees": [],
    }


def test_transcripts_sort_and_direction(api):
    ascending = api.get("/api/transcripts", params={"sort": "session_id", "dir": "asc"})
    descending = api.get("/api/transcripts", params={"sort": "session_id", "dir": "desc"})
    assert _ids(ascending) == ["aaa-1", "bbb-2", "ccc-3"]
    assert _ids(descending) == ["ccc-3", "bbb-2", "aaa-1"]


@pytest.mark.parametrize(
    "params",
    [{"sort": "path"}, {"sort": "nope"}, {"dir": "sideways"}, {"limit": 0}, {"limit": 100000}, {"offset": -1}],
)
def test_transcripts_bad_parameters_are_422_not_a_crash(api, params):
    assert api.get("/api/transcripts", params=params).status_code == 422


def test_transcripts_flags_live_sessions(seeded, monkeypatch):
    _use_live(monkeypatch, [_live_session("bbb-2")])
    items = {i["session_id"]: i for i in _client().get("/api/transcripts").json()["items"]}
    assert items["bbb-2"]["live"] is True
    assert items["aaa-1"]["live"] is False


# ---------------------------------------------------------------- /api/overview


def test_overview_all_time_has_summary_and_chart_arrays(api):
    body = api.get("/api/overview").json()
    assert body["empty"] is False
    assert body["summary"]["sessions"] == 3
    assert body["summary"]["projects"] == 2
    assert [row["group"] for row in body["groups"]] == ["alpha", "beta"]
    assert body["activity"]


def test_overview_unknown_range_is_422(api):
    assert api.get("/api/overview", params={"range": "Last decade"}).status_code == 422


def test_overview_empty_range_is_an_empty_state_not_an_error(api):
    # The seeded sessions are all from January 2024.
    response = api.get("/api/overview", params={"range": "Yesterday"})
    assert response.status_code == 200
    assert response.json() == {
        "range": "Yesterday",
        "empty": True,
        "available_ranges": ["All time"],
    }


def test_overview_group_order_is_shared_by_the_chart_arrays(api):
    body = api.get("/api/overview").json()
    assert body["group_order"] == [row["group"] for row in body["groups"]]


def test_overview_scoped_to_a_project_only_counts_its_sessions(with_projects):
    body = with_projects.get("/api/overview", params={"project": "/h/alpha", "group_by": "branch"}).json()
    assert body["summary"]["sessions"] == 2
    assert {row["group"] for row in body["groups"]} == {"main", "dev"}
    assert all(row["sessions"] == 1 for row in body["groups"])


def test_overview_group_by_project_is_the_default_for_a_scoped_call(with_projects):
    body = with_projects.get("/api/overview", params={"project": "/h/beta"}).json()
    assert [row["group"] for row in body["groups"]] == ["beta"]


def test_overview_bucket_minutes_sets_the_activity_block_size(api):
    half_hour = api.get("/api/overview").json()["activity"]
    hourly = api.get("/api/overview", params={"bucket_minutes": 60}).json()["activity"]
    assert all(row["minute"] % 30 == 0 for row in half_hour)
    assert all(row["minute"] % 60 == 0 for row in hourly)
    assert sum(r["sessions"] for r in hourly) == sum(r["sessions"] for r in half_hour)


def test_overview_unknown_bucket_minutes_is_422(api):
    assert api.get("/api/overview", params={"bucket_minutes": 45}).status_code == 422


def test_overview_unknown_group_by_is_422(api):
    assert api.get("/api/overview", params={"group_by": "author"}).status_code == 422


@pytest.mark.parametrize("path", ["/h/alph", "/h/alpha/", "..", ""])
def test_overview_for_an_unknown_project_is_404(with_projects, path):
    assert with_projects.get("/api/overview", params={"project": path}).status_code == 404


def test_overview_scoped_projects_with_the_same_basename_are_not_merged(
    isolated_db, write_config, write_transcript, monkeypatch
):
    write_config(isolated_db / "claude.json", {"/h/one/app": {}, "/h/two/app": {}})
    _add_session(isolated_db, write_transcript, "one-1", "/h/one/app", branch="main")
    _add_session(isolated_db, write_transcript, "two-1", "/h/two/app", branch="dev")
    _add_session(isolated_db, write_transcript, "two-2", "/h/two/app", branch="dev")
    snapshot.refresh()
    _use_live(monkeypatch)
    client = _client()

    one = client.get("/api/overview", params={"project": "/h/one/app", "group_by": "branch"}).json()
    two = client.get("/api/overview", params={"project": "/h/two/app", "group_by": "branch"}).json()

    assert one["summary"]["sessions"] == 1 and one["group_order"] == ["main"]
    assert two["summary"]["sessions"] == 2 and two["group_order"] == ["dev"]


def test_overview_scoped_call_still_applies_the_range(with_projects):
    # Every seeded session is from January 2024, so a recent range leaves the project empty.
    response = with_projects.get("/api/overview", params={"project": "/h/alpha", "range": "Past week"})
    assert response.status_code == 200
    assert response.json() == {
        "range": "Past week",
        "empty": True,
        "available_ranges": ["All time"],
    }


# ---------------------------------------------------------------- history-only (pruned) sessions


def _history_only_row(session_id="pruned-1", cwd="/h/alpha", **overrides):
    """A session already pruned from disk - known only from history.db, never ledger.db.

    Timestamps are UTC-aware, matching every real row: scanner.parse_iso_timestamp()
    always attaches an offset, so a real history.db row is never naive - unlike the seeded
    live rows here (parsed from "...Z" timestamps), a naive one would crash sort_transcripts()
    comparing it against them.
    """
    folder = paths.sanitize_project_path(cwd)
    row = {
        "session_id": session_id,
        "path": Path(f"/whatever/{folder}/{session_id}.jsonl"),
        "cwd": cwd,
        "version": "1.0",
        "git_branch": "main",
        "started_at": datetime(2024, 1, 4, 10, 0, 0, tzinfo=timezone.utc),
        "updated_at": datetime(2024, 1, 4, 10, 0, 0, tzinfo=timezone.utc),
        "message_count": 2,
        "cost": 0.1,
        "cost_source": "estimated",
        "unpriced_models": [],
        "cost_state_flagged": False,
        "context": 500,
        "project": "alpha",
        "title": "",
        "last_message": "",
        "first_prompt": "",
    }
    row.update(overrides)
    return row


def test_transcripts_lists_a_history_only_pruned_session(api):
    history.upsert_history_transcripts([_history_only_row()])
    response = api.get("/api/transcripts")
    assert response.status_code == 200
    assert "pruned-1" in _ids(response)
    assert response.json()["total"] == 4


def test_overview_counts_a_history_only_pruned_session(api):
    history.upsert_history_transcripts([_history_only_row()])
    body = api.get("/api/overview").json()
    assert body["summary"]["sessions"] == 4
    by_group = {row["group"]: row["sessions"] for row in body["groups"]}
    assert by_group == {"alpha": 3, "beta": 1}


# ---------------------------------------------------------------- /api/sessions/{id}


def _assistant(message_id, *, new=0, read=0, written=0, tools=(), ts="2024-01-01T10:00:05Z"):
    return {
        "type": "assistant",
        "isSidechain": False,
        "timestamp": ts,
        "message": {
            "id": message_id,
            "model": "claude-sonnet-5",
            "content": [{"type": "tool_use", "name": name, "input": tool_input} for name, tool_input in tools],
            "usage": {
                "input_tokens": new,
                "cache_read_input_tokens": read,
                "cache_creation_input_tokens": written,
                "output_tokens": 10,
            },
        },
    }


@pytest.fixture
def with_turns(isolated_db, write_config, write_transcript):
    """One session, aaa-1 in /h/alpha, with four assistant turns growing 50k -> 81k."""
    write_config(isolated_db / "claude.json", {})
    folder = paths.sanitize_project_path("/h/alpha")
    write_transcript(
        isolated_db / "projects" / folder / "aaa-1.jsonl",
        [
            {"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": "/h/alpha", "version": "1.0",
             "gitBranch": "main", "sessionId": "aaa-1", "message": {"content": "start"}},
            _assistant("m1", new=100, written=49_900, tools=[("Read", {"file_path": "a.py"})]),
            _assistant("m2", read=49_900, written=10_100, tools=[("Bash", {"command": "ls"})]),
            _assistant("m3", read=60_000, written=5_000),
            _assistant("m4", read=65_000, written=16_000),
        ],
    )
    snapshot.refresh()
    return isolated_db


def test_session_detail_has_a_recap_and_turns_that_reconcile(with_turns, monkeypatch):
    _use_live(monkeypatch)
    response = _client().get("/api/sessions/aaa-1")
    assert response.status_code == 200
    body = response.json()
    assert body["readable"] is True
    assert body["live"] is False
    assert body["recap"]["first_prompt"] == "start"
    assert body["recap"]["message_count"] == 5
    assert body["recap"]["context"] == 81_000
    assert body["recap"]["cost_source"] == "estimated"
    assert body["recap"]["unpriced_models"] == []
    assert body["recap"]["cost_state_flagged"] is False

    turns = body["detail"]["turns"]
    assert [t["context"] for t in turns] == [50_000, 60_000, 65_000, 81_000]
    assert turns[0]["tools"] == [{"name": "Read", "hint": "a.py"}]
    attribution = body["detail"]["attribution"]
    assert attribution["floor"] == turns[0]["context"]
    assert attribution["current"] == turns[-1]["context"]
    assert attribution["floor"] + sum(g["tokens"] for g in attribution["by_tool"]) == attribution["current"]


def test_session_detail_breakdown_without_startup_content_has_growth_and_a_remainder(with_turns, monkeypatch):
    _use_live(monkeypatch)
    detail = _client().get("/api/sessions/aaa-1").json()["detail"]

    breakdown = detail["breakdown"]
    assert breakdown["snapshots"] == [{"position": 0, "categories": []}]
    assert len(breakdown["turns"]) == len(detail["turns"])
    last = breakdown["turns"][-1]
    assert {g["tool"]: g["tokens"] for g in last["growth"]} == {"Read": 10_000, "Bash": 5_000, "prompt / text": 16_000}
    assert last["remainder"] == 50_000  # the first response's whole context


def test_session_detail_breakdown_carries_startup_categories_that_sum_to_each_context(
    isolated_db, write_config, write_transcript, monkeypatch
):
    write_config(isolated_db / "claude.json", {})
    folder = paths.sanitize_project_path("/h/alpha")
    skills = {"type": "attachment", "attachment": {
        "type": "skill_listing", "isInitial": True, "skillCount": 2, "names": ["a", "b"],
        "content": "- a: " + "x" * 400 + "\n- b: " + "y" * 200}}
    write_transcript(
        isolated_db / "projects" / folder / "aaa-1.jsonl",
        [
            {"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": "/h/alpha", "version": "1.0",
             "gitBranch": "main", "sessionId": "aaa-1", "message": {"content": "start"}},
            skills,
            _assistant("m1", read=10_000),
            _assistant("m2", read=12_000, tools=[("Read", {})]),
        ],
    )
    snapshot.refresh()
    _use_live(monkeypatch)

    detail = _client().get("/api/sessions/aaa-1").json()["detail"]

    [startup_snapshot] = detail["breakdown"]["snapshots"]
    [category] = startup_snapshot["categories"]
    assert category["name"] == "Skills"
    assert category["tokens"] == sum(item["tokens"] for item in category["items"]) > 0
    for row, turn in zip(detail["breakdown"]["turns"], detail["turns"]):
        assert category["tokens"] + sum(g["tokens"] for g in row["growth"]) + row["remainder"] == turn["context"]


def test_session_detail_breakdown_failure_drops_only_the_breakdown(with_turns, monkeypatch):
    _use_live(monkeypatch)
    monkeypatch.setattr(context_breakdown, "build_breakdown", lambda *_a: (_ for _ in ()).throw(KeyError("odd")))
    context_detail._detail_cache.clear()

    detail = _client().get("/api/sessions/aaa-1").json()["detail"]

    assert detail["breakdown"] is None
    assert len(detail["turns"]) == 4


def test_session_detail_for_a_live_session_is_flagged_and_uses_the_registry_cwd(with_turns, monkeypatch):
    _use_live(monkeypatch, [_live_session("aaa-1", cwd="/h/alpha")])
    body = _client().get("/api/sessions/aaa-1").json()
    assert body["live"] is True
    assert body["readable"] is True


def test_session_only_known_to_the_registry_gets_a_recap_from_it(isolated_db, monkeypatch):
    _use_live(monkeypatch, [_live_session("fresh-1")])
    body = _client().get("/api/sessions/fresh-1").json()
    assert body["live"] is True
    assert body["readable"] is False
    assert body["detail"] is None
    assert body["recap"]["message_count"] is None
    assert body["recap"]["cost_source"] is None
    assert body["recap"]["cost_state_flagged"] is False


def test_unreadable_transcript_is_readable_false_not_an_error(api, monkeypatch):
    monkeypatch.setattr(context_detail, "load_detail", lambda session_id, cwd: None)
    response = api.get("/api/sessions/aaa-1")
    assert response.status_code == 200
    body = response.json()
    assert body["readable"] is False
    assert body["detail"] is None
    assert body["recap"]["first_prompt"] == "fix the a.b thing"


def test_unknown_session_is_404(api):
    assert api.get("/api/sessions/nope-404").status_code == 404


# (A literal "../../x" isn't listed: HTTP clients collapse dot segments before sending,
# so it never arrives as a session ID. The encoded forms are what actually reach the route.)
@pytest.mark.parametrize("bad_id", ["a/b", "a%2Fb", "..%2F..%2Fx", "a.b", "a b", "x" * 65, "a\\b"])
def test_malformed_session_ids_are_rejected_before_any_filesystem_access(api, monkeypatch, bad_id):
    def boom(*args, **kwargs):
        raise AssertionError("the filesystem was touched")

    monkeypatch.setattr(context_detail, "load_detail", boom)
    monkeypatch.setattr(context_tail, "transcript_path", boom)
    monkeypatch.setattr(claude_transcripts, "delete_transcript", boom)
    monkeypatch.setattr(queries, "transcript_path_for_session", boom)
    for method in (api.get, api.delete):
        assert method(f"/api/sessions/{bad_id}").status_code in (404, 422)


def test_a_client_supplied_cwd_is_ignored(api, monkeypatch):
    seen = []

    def spy(session_id, cwd):
        seen.append(cwd)
        return None

    monkeypatch.setattr(context_detail, "load_detail", spy)
    api.get("/api/sessions/aaa-1", params={"cwd": "/etc"})
    assert seen == ["/h/alpha"]


# ---------------------------------------------------------------- DELETE /api/sessions/{id}


def test_deleting_a_live_session_is_409_and_keeps_the_file(seeded, monkeypatch):
    _use_live(monkeypatch, [_live_session("bbb-2")])
    path = queries.transcript_path_for_session("bbb-2")
    response = _client().delete("/api/sessions/bbb-2")
    assert response.status_code == 409
    assert path.exists()
    assert queries.transcript_path_for_session("bbb-2") is not None


def test_liveness_for_delete_is_a_fresh_read_not_the_cached_snapshot(seeded, monkeypatch):
    sessions = []
    monkeypatch.setattr(
        deps, "live", LiveSnapshot(load_sessions=lambda: list(sessions), ttl=3600)
    )
    client = _client()
    assert client.get("/api/live").json() == {"sessions": []}  # the cache now says "nothing live"
    sessions.append(_live_session("bbb-2"))
    assert client.delete("/api/sessions/bbb-2").status_code == 409


def test_deleting_a_finished_session_removes_the_file_and_the_row(api):
    path = queries.transcript_path_for_session("bbb-2")
    response = api.delete("/api/sessions/bbb-2")
    assert response.status_code == 200
    assert not path.exists()
    assert "bbb-2" not in _ids(api.get("/api/transcripts"))
    assert api.delete("/api/sessions/bbb-2").status_code == 404


def test_deleting_a_session_purges_its_log_rows_but_keeps_the_issue(api):
    from app.repositories import session_log_store as log_store

    log_store.add_checkpoint("bbb-2", "2024-01-01T10:00:00+00:00", "s", "ledger", "ok", None, "")
    log_store.add_handover("bbb-2", "2024-01-01T11:00:00+00:00", "p", "text")
    issue = log_store.create_issue("issue", "t", "d", "", "2024-01-01T10:00:00+00:00")
    log_store.link_session(issue["id"], "bbb-2", "found", "2024-01-01T10:00:00+00:00")

    assert api.delete("/api/sessions/bbb-2").status_code == 200

    assert log_store.list_checkpoints("bbb-2") == []
    assert log_store.latest_handover("bbb-2") is None
    assert log_store.issue_links([issue["id"]]) == {}
    assert log_store.get_issue(issue["id"]) is not None


def test_deleting_an_unknown_session_is_404(api):
    assert api.delete("/api/sessions/nope-404").status_code == 404


def test_deleting_a_session_logs_one_event_with_its_id(api, logged):
    api.delete("/api/sessions/bbb-2")

    assert _area_events(logged, "session.") == [("session.delete", "INFO", {"session": "bbb-2", "result": "ok"})]


def test_a_refused_session_delete_logs_no_event(seeded, monkeypatch, logged):
    _use_live(monkeypatch, [_live_session("bbb-2")])
    client = _client()

    assert client.delete("/api/sessions/bbb-2").status_code == 409  # live
    assert client.delete("/api/sessions/nope-404").status_code == 404  # unknown

    assert _area_events(logged, "session.") == []


def test_a_failed_transcript_delete_logs_no_session_delete_event(api, monkeypatch, logged):
    monkeypatch.setattr(claude_transcripts, "delete_transcript", lambda session_id: False)

    api.delete("/api/sessions/bbb-2")

    assert _area_events(logged, "session.") == []


# ---------------------------------------------------------------- /api/projects


@pytest.fixture
def with_projects(seeded, write_config, monkeypatch):
    write_config(
        seeded / "claude.json",
        {
            "/h/alpha": {"hasTrustDialogAccepted": True, "lastSessionId": "bbb-2", "mcpServers": {"gh": {}}},
            "/h/beta": {},
        },
    )
    snapshot.refresh()
    _use_live(monkeypatch)
    return _client()


def test_projects_lists_what_the_snapshot_knows(with_projects):
    body = with_projects.get("/api/projects").json()
    by_path = {p["path"]: p for p in body["projects"]}
    assert set(by_path) == {"/h/alpha", "/h/beta"}
    assert by_path["/h/alpha"]["name"] == "alpha"
    assert by_path["/h/alpha"]["trust_accepted"] is True
    assert by_path["/h/alpha"]["mcp_servers"] == ["gh"]


def test_deleting_a_project_removes_its_entry_and_transcripts(with_projects, seeded):
    alpha_files = [queries.transcript_path_for_session(s) for s in ("aaa-1", "bbb-2")]
    response = with_projects.delete("/api/projects", params={"path": "/h/alpha"})
    assert response.status_code == 200
    assert [p["path"] for p in with_projects.get("/api/projects").json()["projects"]] == ["/h/beta"]
    assert not any(path.exists() for path in alpha_files)
    assert _ids(with_projects.get("/api/transcripts")) == ["ccc-3"]
    assert "/h/alpha" not in (seeded / "claude.json").read_text(encoding="utf-8")


@pytest.mark.parametrize("path", ["/h/alph", "/h/alpha/", "/h", "..", "/h/alpha/../beta", ""])
def test_a_project_path_not_in_the_snapshot_is_rejected_and_nothing_is_deleted(with_projects, seeded, path):
    files = [queries.transcript_path_for_session(s) for s in ("aaa-1", "bbb-2", "ccc-3")]
    config_before = (seeded / "claude.json").read_text(encoding="utf-8")
    response = with_projects.delete("/api/projects", params={"path": path})
    assert response.status_code == 404
    assert all(f.exists() for f in files)
    assert (seeded / "claude.json").read_text(encoding="utf-8") == config_before
    assert len(with_projects.get("/api/projects").json()["projects"]) == 2


def test_deleting_a_project_logs_the_folders_removed_and_the_last_name_only(with_projects, logged):
    with_projects.delete("/api/projects", params={"path": "/h/alpha"})

    assert _area_events(logged, "project.") == [
        ("project.delete", "INFO", {"folders": 1, "name": "alpha", "result": "ok"})
    ]
    assert "/h/alpha" not in json.dumps(logged)


def test_a_refused_project_delete_logs_no_event(with_projects, logged):
    assert with_projects.delete("/api/projects", params={"path": "/h/alph"}).status_code == 404

    assert _area_events(logged, "project.") == []


def test_deleting_a_project_without_a_path_is_422(with_projects):
    assert with_projects.delete("/api/projects").status_code == 422


class _FakeRepoCli:
    def __init__(self, remotes, counts):
        self.remotes, self.counts = remotes, counts
        self.paths_run_in: list[str] = []

    def remote_url(self, path):
        self.paths_run_in.append(path)
        return self.remotes.get(path)

    def open_counts(self, path):
        self.paths_run_in.append(path)
        return self.counts.get(path)


@pytest.fixture
def repo_cli(monkeypatch):
    cli = _FakeRepoCli(
        remotes={"/h/alpha": "git@github.com:acme/alpha.git"},
        counts={"/h/alpha": OpenCounts(issues=7, prs=2)},
    )
    monkeypatch.setattr(project_repo_service, "lookup", project_repo_service.ProjectRepoLookup(cli))
    return cli


def test_project_repos_lists_each_known_project_with_its_repo_info(with_projects, repo_cli):
    body = with_projects.get("/api/projects/repos").json()

    by_path = {r["path"]: r for r in body["repos"]}
    assert by_path["/h/alpha"] == {
        "path": "/h/alpha", "host": "GitHub", "url": "https://github.com/acme/alpha", "issues": 7, "prs": 2,
    }
    assert by_path["/h/beta"] == {"path": "/h/beta", "host": None, "url": None, "issues": None, "prs": None}


def test_project_repos_only_run_git_in_known_projects(with_projects, repo_cli):
    with_projects.get("/api/projects/repos", params={"path": "/etc"})

    assert set(repo_cli.paths_run_in) == {"/h/alpha", "/h/beta"}


class _FakeInitCli:
    def __init__(self, answers):
        self.answers = answers  # (path, command) -> InitCheck
        self.paths_run_in: list[str] = []

    def available(self):
        return True

    def check(self, path, command):
        self.paths_run_in.append(path)
        return self.answers.get((path, command), InitCheck("unknown"))


@pytest.fixture
def init_cli(monkeypatch):
    cli = _FakeInitCli(
        {
            ("/h/alpha", "opsx"): InitCheck("up-to-date"),
            ("/h/alpha", "docs"): InitCheck("outdated", (InitBlock("CLAUDE.md", None, "stale"),)),
        }
    )
    monkeypatch.setattr(project_init_service, "lookup", project_init_service.ProjectInitLookup(cli))
    return cli


def test_project_init_status_lists_each_known_project_with_both_commands(with_projects, init_cli):
    body = with_projects.get("/api/projects/init-status").json()

    by_path = {s["path"]: s for s in body["statuses"]}
    assert by_path["/h/alpha"] == {
        "path": "/h/alpha",
        "opsx": {"status": "up-to-date", "blocks": []},
        "docs": {"status": "outdated", "blocks": [{"file": "CLAUDE.md", "section": None, "state": "stale"}]},
    }
    assert by_path["/h/beta"] == {
        "path": "/h/beta", "opsx": {"status": "unknown", "blocks": []}, "docs": {"status": "unknown", "blocks": []},
    }


def test_project_init_status_only_runs_the_check_in_known_projects(with_projects, init_cli):
    with_projects.get("/api/projects/init-status", params={"path": "/etc"})

    assert set(init_cli.paths_run_in) == {"/h/alpha", "/h/beta"}


# ---------------------------------------------------------------- GET /api/remote-mode/qr


def _ready_remote(monkeypatch):
    store = PendingDecisions()
    gateway, _ = _use_remote(monkeypatch, store)
    monkeypatch.setattr(deps.security, "new_token", lambda: TOKEN)  # the session token the gateway issues
    monkeypatch.setattr(deps, "gateway_port", 8080)
    monkeypatch.setattr(banner, "discover_ipv4", lambda: ["192.168.1.20", "10.0.0.5"])
    return gateway


def test_the_qr_is_refused_while_remote_mode_is_not_ready(isolated_db, monkeypatch):
    _ready_remote(monkeypatch)
    response = _client().get("/api/remote-mode/qr")
    assert response.status_code == 409
    assert "not ready" in response.json()["detail"]


def test_the_qr_for_a_local_request_carries_the_svg_and_a_token_free_address(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    encoded = []
    monkeypatch.setattr(banner, "render_qr_svg", lambda text: encoded.append(text) or "<svg/>")
    gateway.start()

    body = _client().get("/api/remote-mode/qr").json()

    # one code per address, token inside each code
    assert encoded == [
        f"https://192.168.1.20:8080/?token={TOKEN}",
        f"https://10.0.0.5:8080/?token={TOKEN}",
    ]
    assert body["svg"] == "<svg/>"
    assert body["display_url"] == "https://192.168.1.20:8080"
    assert TOKEN not in body["display_url"]
    assert body["expires_at"]


def test_the_qr_defaults_to_the_lan_address_when_there_is_no_tailscale_address(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    gateway.start()

    body = _client().get("/api/remote-mode/qr").json()

    assert [(a["kind"], a["address"]) for a in body["addresses"]] == [
        ("lan", "192.168.1.20"),
        ("lan", "10.0.0.5"),
    ]
    assert body["display_url"] == body["addresses"][0]["display_url"]
    assert body["svg"] == body["addresses"][0]["svg"]


def test_the_qr_defaults_to_the_tailscale_address_when_present(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    monkeypatch.setattr(banner, "discover_ipv4", lambda: ["192.168.1.20", "100.101.102.103"])
    gateway.start()

    body = _client().get("/api/remote-mode/qr").json()

    assert [(a["kind"], a["address"]) for a in body["addresses"]] == [
        ("tailscale", "100.101.102.103"),
        ("lan", "192.168.1.20"),
    ]
    assert body["display_url"] == "https://100.101.102.103:8080"
    assert body["svg"] == body["addresses"][0]["svg"]


def test_the_qr_never_puts_the_token_in_a_display_url(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    monkeypatch.setattr(banner, "discover_ipv4", lambda: ["192.168.1.20", "100.101.102.103"])
    gateway.start()

    body = _client().get("/api/remote-mode/qr").json()

    assert TOKEN not in body["display_url"]
    assert all(TOKEN not in entry["display_url"] for entry in body["addresses"])


def test_the_qr_is_refused_when_no_token_exists_even_if_the_gateway_reads_ready(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    gateway.start()
    monkeypatch.setattr(deps, "access_token", None)
    response = _client().get("/api/remote-mode/qr")
    assert response.status_code == 409
    assert "not ready" in response.json()["detail"]


def test_the_qr_is_refused_to_another_device_even_with_the_token(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    gateway.start()

    response = _remote_client().get("/api/remote-mode/qr")

    assert response.status_code == 403
    assert TOKEN not in response.text and "svg" not in response.text


def test_the_qr_is_refused_to_a_device_without_the_token(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    gateway.start()
    assert _remote_client(token=False).get("/api/remote-mode/qr").status_code == 401


def test_issuing_the_qr_logs_the_address_count_and_no_token_link_or_image(isolated_db, monkeypatch, logged):
    gateway = _ready_remote(monkeypatch)
    qr_image = "<svg>distinctive-qr-image-data</svg>"
    monkeypatch.setattr(banner, "render_qr_svg", lambda text: qr_image)
    gateway.start()

    _client().get("/api/remote-mode/qr")

    assert _remote_events(logged) == [("remote.sign_in_code_issued", "INFO", {"addresses": 2})]
    everything = json.dumps(logged)
    assert TOKEN not in everything
    assert "?token=" not in everything
    assert "distinctive-qr-image-data" not in everything
    assert "192.168.1.20:8080/?" not in everything  # the sign-in link


def test_a_refused_qr_logs_no_sign_in_event(isolated_db, monkeypatch, logged):
    gateway = _ready_remote(monkeypatch)
    assert _client().get("/api/remote-mode/qr").status_code == 409  # not ready yet

    gateway.start()
    monkeypatch.setattr(banner, "discover_ipv4", lambda: [])
    assert _client().get("/api/remote-mode/qr").status_code == 409  # ready, but no address

    assert _remote_events(logged) == []


def test_the_qr_needs_a_network_address(isolated_db, monkeypatch):
    gateway = _ready_remote(monkeypatch)
    monkeypatch.setattr(banner, "discover_ipv4", lambda: [])
    gateway.start()
    assert _client().get("/api/remote-mode/qr").status_code == 409


# ---------------------------------------------------------------- startup cleanup


def test_startup_closes_a_gateway_an_earlier_backend_left_running(isolated_db, monkeypatch):
    calls = []

    class Stub:
        def stop_leftovers(self):
            calls.append("stop_leftovers")

    monkeypatch.setattr(deps, "remote", Stub())
    with TestClient(app_main.app):
        pass
    assert calls == ["stop_leftovers"]


# ---------------------------------------------------------------- the session token


def test_each_remote_session_has_its_own_token_and_the_old_one_stops_working(isolated_db, monkeypatch):
    gateway, _ = _use_remote(monkeypatch, PendingDecisions())
    monkeypatch.setattr(deps, "gateway_port", 8080)
    monkeypatch.setattr(banner, "discover_ipv4", lambda: ["192.168.1.20"])
    codes = []
    monkeypatch.setattr(banner, "render_qr_svg", lambda text: codes.append(text) or "<svg/>")

    def phone(token):
        return TestClient(
            app_main.app,
            base_url="http://192.168.1.20:8501",
            client=("192.168.1.50", 5000),
            headers={"Authorization": f"Bearer {token}"},
        )

    assert phone("anything").get("/api/meta").status_code == 401  # off: no token exists
    gateway.start()
    first = deps.access_token
    _client().get("/api/remote-mode/qr")
    assert phone(first).get("/api/meta").status_code == 200

    gateway.stop()
    assert deps.access_token is None
    assert phone(first).get("/api/meta").status_code == 401

    gateway.start()
    second = deps.access_token
    _client().get("/api/remote-mode/qr")
    assert second and second != first
    assert phone(first).get("/api/meta").status_code == 401
    assert phone(second).get("/api/meta").status_code == 200
    assert codes == [f"https://192.168.1.20:8080/?token={first}", f"https://192.168.1.20:8080/?token={second}"]


def test_switching_remote_mode_on_twice_keeps_the_same_token(isolated_db, monkeypatch):
    _use_remote(monkeypatch, PendingDecisions())
    client = _client()
    client.post("/api/remote-mode", json={"enabled": True})
    token = deps.access_token
    client.post("/api/remote-mode", json={"enabled": True})
    assert deps.access_token == token


def test_overview_group_by_worktree_leaves_group_by_branch_alone(
    isolated_db, write_config, write_transcript, monkeypatch
):
    write_config(isolated_db / "claude.json", {"/h/app": {}})
    worktree = "/h/app/.claude/worktrees/fix"
    _add_session(isolated_db, write_transcript, "main-1", "/h/app", branch="main")
    _add_session(isolated_db, write_transcript, "wt-1", worktree, branch="worktree-fix")
    snapshot.refresh()
    _use_live(monkeypatch)
    client = _client()

    by_worktree = client.get("/api/overview", params={"project": "/h/app", "group_by": "worktree"}).json()
    by_branch = client.get("/api/overview", params={"project": "/h/app", "group_by": "branch"}).json()

    assert set(by_worktree["group_order"]) == {"main", "wt fix"}
    assert by_worktree["summary"]["worktrees"] == 1
    assert set(by_branch["group_order"]) == {"main", "worktree-fix"}


def test_transcripts_worktree_filter_sort_and_options(
    isolated_db, write_config, write_transcript, monkeypatch
):
    write_config(isolated_db / "claude.json", {})
    _add_session(isolated_db, write_transcript, "plain", "/h/app", branch="main", ts="2024-01-01T10:00:00Z")
    _add_session(isolated_db, write_transcript, "in-fix", "/h/app/.claude/worktrees/fix",
                 branch="worktree-fix", ts="2024-01-02T10:00:00Z")
    _add_session(isolated_db, write_transcript, "in-docs", "/h/app/.claude/worktrees/docs",
                 branch="worktree-docs", ts="2024-01-03T10:00:00Z")
    snapshot.refresh()
    _use_live(monkeypatch)
    client = _client()

    filtered = client.get("/api/transcripts", params={"worktree": "fix", "branch": "worktree-fix"}).json()
    assert [i["session_id"] for i in filtered["items"]] == ["in-fix"]
    assert filtered["items"][0]["worktree"] == "fix"
    assert filtered["items"][0]["git_branch"] == "worktree-fix"
    assert filtered["options"]["worktrees"] == ["docs", "fix"]

    assert client.get("/api/transcripts", params={"worktree": "fix", "branch": "main"}).json()["total"] == 0

    for direction, expected in (("asc", ["in-docs", "in-fix", "plain"]), ("desc", ["in-fix", "in-docs", "plain"])):
        rows = client.get("/api/transcripts", params={"sort": "worktree", "dir": direction}).json()["items"]
        assert [i["session_id"] for i in rows] == expected
        assert rows[-1]["worktree"] == ""


def test_always_allow_on_a_portal_prompt_reaches_the_held_request(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_portal_hook(store)

    assert _answer("live-1", prompt["id"], {"decision": "allow", "always": True}).status_code == 200
    thread.join(5)

    assert result["response"].json() == {"decision": "allow", "always": True}


def test_always_is_ignored_on_a_relayed_prompt(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_hook(store)

    assert _answer("live-1", prompt["id"], {"decision": "allow", "always": True}).status_code == 200
    thread.join(5)

    assert result["response"].json() == {"decision": "allow"}


@pytest.mark.parametrize("decision", ["deny", "answer"])
def test_always_only_goes_with_allow(isolated_db, monkeypatch, decision):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_portal_hook(store)

    refused = _answer("live-1", prompt["id"], {"decision": decision, "always": True})

    assert refused.status_code == 422
    assert [p["id"] for p in store.for_session("live-1")] == [prompt["id"]]
    store.clear("live-1", prompt["id"])
    thread.join(5)


def test_a_plain_allow_on_a_portal_prompt_carries_no_always(isolated_db, monkeypatch):
    store = PendingDecisions()
    monkeypatch.setattr(deps, "decisions", store)
    _use_live(monkeypatch, [_live_session("live-1")])
    thread, result, prompt = _start_portal_hook(store)

    assert _answer("live-1", prompt["id"], {"decision": "allow"}).status_code == 200
    thread.join(5)

    assert result["response"].json() == {"decision": "allow"}


# ---------------------------------------------------------------- lineage: parents, children, subagents


def _lineage_fixture(root, write_config, write_transcript, links):
    """mock-parent (/h/alpha), mock-child, mock-orphan and mock-solo, linked by `links` (child, parent)."""
    write_config(root / "claude.json", {})
    for index, session_id in enumerate(("mock-parent", "mock-child", "mock-orphan", "mock-solo")):
        _add_session(root, write_transcript, session_id, "/h/alpha", ts=f"2024-01-0{index + 1}T10:00:00Z")
    lines = [json.dumps({"child": c, "parent": p, "at": "2024-01-01T10:00:00Z", "source": "hook"}) for c, p in links]
    paths.session_links_path().write_text("\n".join(lines) + "\n", encoding="utf-8")
    snapshot.refresh()


def _set_costs(**costs):
    with connection.connect() as conn:
        for session_id, cost in costs.items():
            conn.execute("UPDATE transcripts SET cost = ? WHERE session_id = ?", (cost, session_id.replace("_", "-")))


def _add_subagent(session_id, agent_id, *, parent_agent_id=None, cost=0.5, started="2024-01-01T10:01:00+00:00"):
    with connection.connect() as conn:
        conn.execute(
            "INSERT INTO subagents (session_id, agent_id, parent_agent_id, agent_type, description, model,"
            " started_at, updated_at, message_count, cost, unpriced_models, depth)"
            " VALUES (?, ?, ?, 'Explore', 'look around', 'claude-sonnet-5', ?, ?, 2, ?, '[]', NULL)",
            (session_id, agent_id, parent_agent_id, started, started, cost),
        )


@pytest.fixture
def lineage_api(isolated_db, write_config, write_transcript, monkeypatch):
    _lineage_fixture(
        isolated_db, write_config, write_transcript,
        [("mock-child", "mock-parent"), ("mock-orphan", "mock-gone")],
    )
    _set_costs(mock_parent=2.0, mock_child=0.4)
    _add_subagent("mock-parent", "mock-agent-a")
    _add_subagent("mock-parent", "mock-agent-b", parent_agent_id="mock-agent-a", cost=0.25)
    _use_live(monkeypatch)
    return _client()


def test_list_omits_a_child_while_its_parent_is_listed_and_counts_top_level_only(lineage_api):
    body = lineage_api.get("/api/transcripts").json()
    assert sorted(item["session_id"] for item in body["items"]) == ["mock-orphan", "mock-parent", "mock-solo"]
    assert body["total"] == 3
    assert lineage_api.get("/api/transcripts", params={"limit": 1}).json()["total"] == 3


def test_list_shows_an_orphan_top_level_with_no_parent(lineage_api):
    rows = {item["session_id"]: item for item in lineage_api.get("/api/transcripts").json()["items"]}
    assert rows["mock-orphan"]["parent_session_id"] is None


def test_list_rows_carry_helper_counts(lineage_api):
    rows = {item["session_id"]: item for item in lineage_api.get("/api/transcripts").json()["items"]}
    assert (rows["mock-parent"]["subagent_count"], rows["mock-parent"]["child_count"]) == (2, 1)
    assert (rows["mock-solo"]["subagent_count"], rows["mock-solo"]["child_count"]) == (0, 0)


def test_detail_totals_a_parent_with_its_child(lineage_api):
    body = lineage_api.get("/api/sessions/mock-parent").json()
    assert body["recap"]["cost"] == 2.0
    assert body["total_with_children"] == pytest.approx(2.40)
    assert [c["session_id"] for c in body["children"]] == ["mock-child"]
    assert body["children"][0]["parent_session_id"] == "mock-parent"
    assert body["parent"] is None


def test_detail_subagents_are_a_tree_and_do_not_change_the_total(lineage_api):
    body = lineage_api.get("/api/sessions/mock-parent").json()
    (top,) = body["subagents"]
    assert top["agent_id"] == "mock-agent-a"
    assert [c["agent_id"] for c in top["children"]] == ["mock-agent-b"]
    assert body["total_with_children"] == pytest.approx(2.40)


def test_detail_of_a_child_names_its_parent(lineage_api):
    body = lineage_api.get("/api/sessions/mock-child").json()
    assert body["parent"]["session_id"] == "mock-parent"
    assert body["total_with_children"] == pytest.approx(0.4)


def test_detail_recap_carries_first_prompt_and_version(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    _add_session(isolated_db, write_transcript, "mock-solo", "/h/alpha", version="9.9.9", text="start here")
    snapshot.refresh()
    _use_live(monkeypatch)
    recap = _client().get("/api/sessions/mock-solo").json()["recap"]
    assert (recap["first_prompt"], recap["version"]) == ("start here", "9.9.9")


def test_helpers_route_returns_subagents_and_children_from_sqlite_only(lineage_api, monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("a transcript was read")

    monkeypatch.setattr(session_service.detail, "load_detail", forbidden)
    body = lineage_api.get("/api/sessions/mock-parent/helpers").json()
    assert [n["agent_id"] for n in body["subagents"]] == ["mock-agent-a"]
    assert [c["session_id"] for c in body["children"]] == ["mock-child"]


def test_helpers_route_refuses_a_malformed_id(lineage_api):
    assert lineage_api.get("/api/sessions/bad.id/helpers").status_code == 422


def test_helpers_route_is_404_for_an_unknown_session(lineage_api):
    assert lineage_api.get("/api/sessions/mock-missing/helpers").status_code == 404
