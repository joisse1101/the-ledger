"""Write a handover over HTTP, with a fake model."""

import dataclasses
import threading
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.infra.claude_cli import ClaudeRunFailed
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.db import snapshot
from app.repositories import session_log_store as store
from app.services import claude_run_service, handover_service
from test_api_data import TOKEN, _add_session, _client, _remote_client

SID = "mock-a"
ANSWER = "## Goal\nShip it\n\n## Next step\nRun tests"


class FakeCli:
    def __init__(self):
        self.error = None
        self.calls = 0
        self.answer = ANSWER

    def ask(self, prompt, model="haiku"):
        self.calls += 1
        if self.error:
            raise self.error
        return self.answer


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch, tmp_path):
    write_config(isolated_db / "claude.json", {})
    folder = tmp_path / "work" / "alpha"
    folder.mkdir(parents=True)
    _add_session(isolated_db, write_transcript, SID, str(folder), text="build the parser",
                 ts=(datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))
    snapshot.refresh()
    fake = FakeCli()
    monkeypatch.setattr(handover_service, "cli", fake)
    session = ClaudeSession(
        pid=7, session_id=SID, cwd=str(folder), name="n", status="idle", kind="interactive", entrypoint="cli",
        version="2", started_at=None, updated_at=datetime.now(timezone.utc) - timedelta(minutes=30),
        status_updated_at=None, raw={}, project="alpha",
    )
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [session], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return fake, folder


def _card():
    return next(c for c in _client().get("/api/timeline").json()["cards"] if c["session_id"] == SID)


def _write(body=None, client=None):
    return (client or _client()).post(f"/api/sessions/{SID}/handover/write", json={"confirmed": True} if body is None else body)


def test_write_answers_202_then_saves_a_handover_and_the_card_becomes_handed_over(world, isolated_db):
    resp = _write()
    assert resp.status_code == 202 and resp.json()["run"]["state"] == "running"
    claude_run_service.wait(SID)
    card = _card()
    assert card["handover"] is not None and card["handover_failure"] is None
    run = card["claude"]["run"]
    assert (run["action"], run["state"], run["model"]) == ("handover", "done", "sonnet")
    assert run["result"]["handover"]["text"] == ANSWER and run["result"]["follow_up"]["status"] == "waiting"


def test_a_write_without_the_confirmed_flag_is_refused_and_runs_nothing(world):
    fake, _ = world
    fake.calls = 0
    for body in ({}, {"confirmed": False}):
        assert _write(body).status_code == 422
    assert _client().post(f"/api/sessions/{SID}/handover/write").status_code == 422
    assert fake.calls == 0 and _card()["claude"]["run"] is None


def test_a_failed_write_saves_nothing_and_leaves_the_reason_on_the_card(world):
    fake, _ = world
    fake.error = ClaudeRunFailed("Sign in to Claude Code, then Retry.")
    assert _write().status_code == 202
    claude_run_service.wait(SID)
    card = _card()
    assert card["handover"] is None and card["status"] == "your-turn"
    assert card["handover_failure"]["error"].startswith("Sign in")
    assert (card["claude"]["run"]["state"], card["claude"]["run"]["error"]) == ("failed", "Sign in to Claude Code, then Retry.")
    # Retry goes back through the confirmation and clears the failure when it works.
    fake.error = None
    assert _write().status_code == 202
    claude_run_service.wait(SID)
    assert _card()["handover"] is not None and _card()["handover_failure"] is None


def test_the_after_save_hook_runs_once_with_the_saved_handover(world, monkeypatch):
    seen = []
    monkeypatch.setattr(handover_service, "after_handover_saved", lambda sid, handover: seen.append((sid, handover["text"])))
    _write()
    claude_run_service.wait(SID)
    assert seen == [(SID, ANSWER)]


def test_a_second_write_while_one_runs_is_409_already_running(world, monkeypatch):
    gate = threading.Event()
    monkeypatch.setattr(handover_service, "run", lambda sid: gate.wait(5) and {"handover": {}, "follow_up": None})
    from app.services import claude_actions_service
    monkeypatch.setitem(claude_actions_service.RUNNERS, "handover", ("sonnet", handover_service.run))
    assert _write().status_code == 202
    resp = _write()
    assert (resp.status_code, resp.json()["detail"]) == (409, "Already running.")
    assert _card()["claude"]["run"]["state"] == "running"
    gate.set()
    claude_run_service.wait(SID)


def test_write_is_local_only(world):
    remote = _remote_client()
    resp = _write(client=remote)
    assert (resp.status_code, resp.json()["detail"]) == (403, "Only on the PC the Ledger runs on.")
    assert _write(client=_remote_client(csrf=False)).status_code == 403
    assert world[0].calls == 0


def test_the_old_retry_route_is_gone(world):
    assert _client().post(f"/api/sessions/{SID}/handover/retry").status_code in (404, 405)


def test_a_working_session_is_409_and_nothing_runs(world, monkeypatch):
    session = deps.live._load_sessions()[0]
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [dataclasses.replace(session, status="busy")],
        live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    resp = _write()
    assert (resp.status_code, resp.json()["detail"]) == (409, "A turn is running. Wait until it ends.")
    assert world[0].calls == 0


def test_a_handed_over_session_can_write_again_and_an_ended_one_works(world, monkeypatch):
    fake, _ = world
    _write()
    claude_run_service.wait(SID)
    assert _card()["status"] == "handed-over" and _card()["claude"]["write_handover"]["again"] is True
    fake.answer = "## Goal\nsecond"
    assert _write().status_code == 202
    claude_run_service.wait(SID)
    assert store.latest_handover(SID)["text"] == "## Goal\nsecond"
    # Not live any more: Ended.
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    fake.answer = "## Goal\nthird"
    assert _write().status_code == 202
    claude_run_service.wait(SID)
    assert store.latest_handover(SID)["text"] == "## Goal\nthird"


def test_the_resume_from_handover_route_is_gone(world):
    assert _client().post(f"/api/sessions/{SID}/resume-from-handover", json={}).status_code in (404, 405)




def test_the_session_card_carries_its_status_flag_count_and_follow_up(world):
    first = _client().get(f"/api/sessions/{SID}").json()
    assert first["status"] == "your-turn" and first["flag_count"] == 0
    assert first["handover"] is None
    assert first["follow_up"] == {"waiting": None, "continued_in": None, "continues": None}
    _write()
    claude_run_service.wait(SID)
    card = _client().get(f"/api/sessions/{SID}").json()
    assert card["status"] == "handed-over" and card["status_label"] == "Handed over"
    assert card["follow_up"]["waiting"]["id"] and card["follow_up"]["continued_in"] is None


@pytest.mark.parametrize("sent", [None, {"started": True}])
def test_a_handover_run_answers_the_note_and_point_it_was_asked_with(world, sent):
    fake, _ = world
    fake.error = ClaudeRunFailed("Sign in to Claude Code, then Retry.")
    body = {"confirmed": True, "note": " stopped at the tests ", "point": sent}

    started = _write(body).json()["run"]
    claude_run_service.wait(SID)

    expected = {"note": "stopped at the tests", "point": sent}
    assert started["request"] == expected
    run = _client().get(f"/api/sessions/{SID}/handover/run").json()["run"]
    assert (run["state"], run["request"]) == ("failed", expected)
    assert _card()["claude"]["run"]["request"] == expected


def test_a_handover_run_with_no_note_or_point_answers_an_empty_request_until_a_restart(world):
    _write()
    claude_run_service.wait(SID)
    url = f"/api/sessions/{SID}/handover/run"
    assert _client().get(url).json()["run"]["request"] == {"note": "", "point": None}

    claude_run_service.reset()  # what a restart does to the runs

    assert _client().get(url).json() == {"run": None}


def test_write_handover_reaches_the_real_command_line_with_model_sonnet(world, monkeypatch):
    import subprocess
    from app.infra.claude_cli import ClaudeCli

    calls = []

    def fake_run(args, **kwargs):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, ANSWER, "")

    monkeypatch.setattr(handover_service, "cli", ClaudeCli(run=fake_run, which=lambda name: "C:/bin/claude.exe"))
    _write()
    claude_run_service.wait(SID)
    assert len(calls) == 1
    assert calls[0][calls[0].index("--model") + 1] == "sonnet"


def _post(route, body, client=None):
    return (client or _client()).post(f"/api/sessions/{SID}/handover/{route}", json=body)


def test_the_estimate_takes_an_empty_body_or_a_note_and_a_point(world):
    plain = _client().post(f"/api/sessions/{SID}/handover/estimate")
    with_both = _post("estimate", {"note": "n" * 400, "point": {"message_index": 0}})

    assert plain.status_code == 200 and with_both.status_code == 200
    assert with_both.json()["input_tokens"] > plain.json()["input_tokens"] + 100


@pytest.mark.parametrize("point", [{}, {"message_index": 0, "started": True}, {"started": False}, {"other": 1}])
def test_a_point_is_exactly_one_thing(world, point):
    for route in ("estimate", "write"):
        assert _post(route, {"confirmed": True, "point": point}).status_code == 422


def test_a_write_from_a_point_flags_it_and_the_same_point_is_then_409_before_anything_runs(world):
    body = {"confirmed": True, "note": " finish it ", "point": {"message_index": 0}}
    assert _post("write", body).status_code == 202
    claude_run_service.wait_all()

    result = claude_run_service.get(SID)["result"]

    follow_up = _client().get(f"/api/follow-ups/{result['follow_up']['id']}").json()["follow_up"]
    assert follow_up["note"] == "finish it" and follow_up["flags"][0]["message_index"] == 0
    claude_run_service.reset()
    for route in ("estimate", "write"):
        assert _post(route, body).status_code == 409
        assert _post(route, {"confirmed": True, "point": {"message_index": 99}}).status_code == 404
    assert claude_run_service.get(SID) is None


def _run_of(session_id=SID, client=None):
    return (client or _client()).get(f"/api/sessions/{session_id}/handover/run")


def test_the_run_route_shows_a_running_handover_and_then_its_result(world, monkeypatch):
    fake, _ = world
    gate = threading.Event()
    monkeypatch.setattr(fake, "ask", lambda prompt, model="haiku": gate.wait(5) and ANSWER)
    assert _run_of().json() == {"run": None}
    _write()

    running = _run_of().json()["run"]
    gate.set()
    claude_run_service.wait_all()
    done = _run_of().json()["run"]

    assert (running["action"], running["state"]) == ("handover", "running") and "result" not in running
    assert done["state"] == "done" and done["result"]["follow_up"]["status"] == "waiting"
    assert _run_of(client=_remote_client()).json()["run"] == done


def test_the_run_route_gives_the_reason_of_a_failed_run(world):
    fake, _ = world
    fake.error = ClaudeRunFailed("Sign in to Claude Code first.")
    _write()
    claude_run_service.wait_all()

    run = _run_of().json()["run"]

    assert (run["state"], run["error"]) == ("failed", "Sign in to Claude Code first.")


def test_the_run_route_answers_null_without_a_known_handover_run_and_404_for_an_unknown_session(world):
    _write()
    claude_run_service.wait_all()
    claude_run_service.reset()  # what a restart leaves
    assert _run_of().json() == {"run": None}
    claude_run_service.start(SID, "summarise", "haiku", lambda: {})
    claude_run_service.wait_all()
    assert _run_of().json() == {"run": None}
    assert _run_of("mock-nope").status_code == 404
