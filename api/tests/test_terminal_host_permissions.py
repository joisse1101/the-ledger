"""The host's permission callback against a stub backend (an httpx mock transport): one test per answer kind.

No real backend or `claude` runs. The stub records each request the host sends and replies with the body
the real decisions route would return.
"""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any, Callable, Optional

import httpx
import pytest
from claude_agent_sdk import PermissionResultAllow, PermissionResultDeny, PermissionUpdate, ToolPermissionContext
from claude_agent_sdk.types import PermissionRuleValue

from log_events import events
from app.terminal_host.permissions import (
    BadBackendUrlError,
    DecisionBroker,
    checked_backend_url,
)
from app.terminal_host.sessions import Session, SessionTarget

CLAUDE_ID = "6a5d1f0e-3c2b-4b7a-8d19-0e4f5a6b7c8d"
BACKEND = "http://127.0.0.1:8501"
TARGET = SessionTarget(target_id="t1", path="C:\\repo", guard_root="C:\\repo", label="repo")
QUESTION = {
    "questions": [
        {"question": "Which fruit?", "header": "Fruit", "multiSelect": True,
         "options": [{"label": "Apple", "description": ""}, {"label": "Banana", "description": ""}]}
    ]
}


class StubBackend:
    """Stands in for the backend: `reply` returns the JSON body (or raises) for each request it receives."""

    def __init__(self, reply: Callable[[httpx.Request], Any]) -> None:
        self.requests: list[httpx.Request] = []
        self.reply = reply
        self.entered = asyncio.Event()
        self.withdrawn = False

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        self.entered.set()
        try:
            body = self.reply(request)
            if asyncio.iscoroutine(body):
                body = await body
        except asyncio.CancelledError:
            self.withdrawn = True  # the real route withdraws the prompt when the client goes away
            raise
        return httpx.Response(200, json=body)

    @property
    def last_body(self) -> dict:
        return json.loads(self.requests[-1].content)


def answering(body: Any) -> StubBackend:
    return StubBackend(lambda request: body)


def make_session(tmp_path: Path, claude_id: Optional[str] = CLAUDE_ID) -> Session:
    return Session("portal-1", TARGET, "local", "2026-01-01T00:00:00+00:00", tmp_path / "s.json", claude_id)


def context(*suggestions: Any) -> ToolPermissionContext:
    return ToolPermissionContext(suggestions=list(suggestions), tool_use_id="toolu_1")


def broker_with(stub: StubBackend, url: Optional[str] = BACKEND) -> DecisionBroker:
    broker = DecisionBroker(transport=httpx.MockTransport(stub))
    if url is not None:
        broker.set_backend_url(url)
    return broker


async def ask(broker: DecisionBroker, session: Session, tool: str = "Bash", tool_input: Optional[dict] = None, ctx=None):
    can_use_tool = broker.factory_for(session)
    return await can_use_tool(tool, tool_input or {"command": "git status"}, ctx or context())


def run(coro):
    return asyncio.run(coro)


def test_the_request_goes_to_the_decisions_route_of_the_claude_session_with_portal_set(tmp_path):
    stub = answering({"decision": "allow"})

    run(ask(broker_with(stub), make_session(tmp_path), "Bash", {"command": "ls"}))

    request = stub.requests[0]
    assert request.method == "POST" and str(request.url) == f"{BACKEND}/api/sessions/{CLAUDE_ID}/decisions"
    assert request.headers["x-requested-with"] == "ledger"
    assert stub.last_body == {"tool_name": "Bash", "tool_input": {"command": "ls"}, "portal": True}


def test_allow_becomes_an_allow(tmp_path):
    result = run(ask(broker_with(answering({"decision": "allow"})), make_session(tmp_path)))

    assert isinstance(result, PermissionResultAllow)
    assert result.updated_input is None and result.updated_permissions is None


def test_always_allow_adds_the_suggested_rules(tmp_path):
    suggestion = PermissionUpdate(
        type="addRules", rules=[PermissionRuleValue(tool_name="Bash", rule_content="git status")],
        behavior="allow", destination="localSettings",
    )
    stub = answering({"decision": "allow", "always": True})

    result = run(ask(broker_with(stub), make_session(tmp_path), ctx=context(suggestion)))

    assert isinstance(result, PermissionResultAllow) and result.updated_permissions == [suggestion]


def test_always_allow_without_a_suggestion_is_a_plain_allow(tmp_path):
    result = run(ask(broker_with(answering({"decision": "allow", "always": True})), make_session(tmp_path)))

    assert isinstance(result, PermissionResultAllow) and result.updated_permissions is None


def test_deny_carries_the_reason_or_a_default(tmp_path):
    with_reason = run(ask(broker_with(answering({"decision": "deny", "reason": "not that one"})), make_session(tmp_path)))
    without = run(ask(broker_with(answering({"decision": "deny", "reason": None})), make_session(tmp_path)))

    assert isinstance(with_reason, PermissionResultDeny) and with_reason.message == "not that one"
    assert isinstance(without, PermissionResultDeny) and without.message


def test_question_answers_are_allowed_with_updated_input_keyed_by_question(tmp_path):
    stub = answering({"decision": "answer", "answers": {"Which fruit?": "Apple"}})

    result = run(ask(broker_with(stub), make_session(tmp_path), "AskUserQuestion", QUESTION))

    assert isinstance(result, PermissionResultAllow)
    assert result.updated_input == {**QUESTION, "answers": {"Which fruit?": "Apple"}}


def test_a_multi_select_answer_joins_the_labels_with_a_comma_and_a_space(tmp_path):
    stub = answering({"decision": "answer", "answers": {"Which fruit?": ["Apple", "Banana"]}})

    result = run(ask(broker_with(stub), make_session(tmp_path), "AskUserQuestion", QUESTION))

    assert isinstance(result, PermissionResultAllow)
    assert result.updated_input["answers"] == {"Which fruit?": "Apple, Banana"}


@pytest.mark.parametrize(
    "answers", [None, {}, {"Which fruit?": 5}, {"Which fruit?": []}, {"Which fruit?": [1]}, ["Apple"]]
)
def test_a_malformed_question_answer_is_denied(tmp_path, answers):
    result = run(ask(broker_with(answering({"decision": "answer", "answers": answers})), make_session(tmp_path),
                     "AskUserQuestion", QUESTION))

    assert isinstance(result, PermissionResultDeny)


def test_approving_a_plan_allows_exit_plan_mode(tmp_path):
    plan = {"plan": "1. do it", "planFilePath": "C:\\plan.md"}

    result = run(ask(broker_with(answering({"decision": "allow"})), make_session(tmp_path), "ExitPlanMode", plan))

    assert isinstance(result, PermissionResultAllow)


def test_keep_planning_denies_with_the_users_note_as_the_message(tmp_path):
    stub = answering({"decision": "deny", "reason": "split step 2 first"})

    result = run(ask(broker_with(stub), make_session(tmp_path), "ExitPlanMode", {"plan": "p", "planFilePath": "x"}))

    assert isinstance(result, PermissionResultDeny) and result.message == "split step 2 first"
    assert not result.interrupt


def test_an_answer_of_the_wrong_kind_for_the_tool_is_denied(tmp_path):
    stub = answering({"decision": "answer", "answers": {"q": "a"}})  # answers only fit AskUserQuestion

    result = run(ask(broker_with(stub), make_session(tmp_path), "Bash"))

    assert isinstance(result, PermissionResultDeny)


@pytest.mark.parametrize("body", [{"decision": None}, {"decision": "maybe"}, {}, [], "text", None])
def test_a_null_or_unknown_answer_is_denied(tmp_path, body):
    result = run(ask(broker_with(answering(body)), make_session(tmp_path)))

    assert isinstance(result, PermissionResultDeny) and result.message


def test_a_backend_that_cannot_be_reached_is_a_deny_not_a_hang(tmp_path):
    def refuse(request):
        raise httpx.ConnectError("refused")

    result = run(asyncio.wait_for(ask(broker_with(StubBackend(refuse)), make_session(tmp_path)), 2))

    assert isinstance(result, PermissionResultDeny) and result.message


def test_a_backend_error_status_is_a_deny(tmp_path):
    def failing(request):
        return httpx.Response(500)

    broker = DecisionBroker(transport=httpx.MockTransport(failing))
    broker.set_backend_url(BACKEND)

    result = run(ask(broker, make_session(tmp_path)))

    assert isinstance(result, PermissionResultDeny)


def test_a_non_json_reply_is_a_deny(tmp_path):
    broker = DecisionBroker(transport=httpx.MockTransport(lambda request: httpx.Response(200, text="<html>")))
    broker.set_backend_url(BACKEND)

    assert isinstance(run(ask(broker, make_session(tmp_path))), PermissionResultDeny)


def test_without_a_backend_url_or_a_claude_session_id_the_request_is_denied_without_asking(tmp_path):
    stub = answering({"decision": "allow"})

    no_url = run(ask(broker_with(stub, url=None), make_session(tmp_path)))
    no_id = run(ask(broker_with(stub), make_session(tmp_path, claude_id=None)))

    assert isinstance(no_url, PermissionResultDeny) and isinstance(no_id, PermissionResultDeny)
    assert stub.requests == []


def test_the_url_and_session_id_are_read_at_call_time(tmp_path):
    stub = answering({"decision": "allow"})
    broker = broker_with(stub)
    session = make_session(tmp_path, claude_id=None)
    can_use_tool = broker.factory_for(session)

    async def scenario():
        broker.set_backend_url("http://127.0.0.1:8777")  # the backend restarted on another port
        session.claude_session_id = "cleared-id"  # /clear gave the session a new id
        return await can_use_tool("Bash", {}, context())

    assert isinstance(run(scenario()), PermissionResultAllow)
    assert str(stub.requests[0].url) == "http://127.0.0.1:8777/api/sessions/cleared-id/decisions"


def test_the_request_is_held_without_a_timeout_until_it_is_answered(tmp_path):
    async def scenario():
        gate = asyncio.Event()

        async def slow(request):
            await gate.wait()
            return {"decision": "allow"}

        stub = StubBackend(slow)
        task = asyncio.ensure_future(ask(broker_with(stub), make_session(tmp_path)))
        await stub.entered.wait()
        await asyncio.sleep(0.1)
        assert not task.done()  # still waiting for a person
        gate.set()
        return await asyncio.wait_for(task, 2)

    assert isinstance(run(scenario()), PermissionResultAllow)


def test_cancelling_the_session_withdraws_the_held_request_and_denies(tmp_path):
    async def scenario():
        async def never(request):
            await asyncio.Event().wait()

        stub = StubBackend(never)
        session = make_session(tmp_path)
        broker = broker_with(stub)
        task = asyncio.ensure_future(ask(broker, session))
        await stub.entered.wait()

        session.cancel_decisions()  # what end, Stop and death call
        result = await asyncio.wait_for(task, 2)

        assert isinstance(result, PermissionResultDeny)
        assert stub.withdrawn
        assert broker._held == {}

    run(scenario())


def test_cancelling_one_session_leaves_the_others_waiting(tmp_path):
    async def scenario():
        async def slow(request):
            await asyncio.sleep(0.3)
            return {"decision": "allow"}

        stub = StubBackend(slow)
        broker = broker_with(stub)
        first, second = make_session(tmp_path), make_session(tmp_path)
        second.id = "portal-2"
        task_first = asyncio.ensure_future(ask(broker, first))
        task_second = asyncio.ensure_future(ask(broker, second))
        await asyncio.sleep(0.05)

        first.cancel_decisions()

        assert isinstance(await task_first, PermissionResultDeny)
        assert isinstance(await task_second, PermissionResultAllow)

    run(scenario())


def test_the_sdk_cancelling_the_callback_stops_waiting_on_the_backend(tmp_path):
    async def scenario():
        async def never(request):
            await asyncio.Event().wait()

        stub = StubBackend(never)
        task = asyncio.ensure_future(ask(broker_with(stub), make_session(tmp_path)))
        await stub.entered.wait()

        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await asyncio.sleep(0.05)

        assert stub.withdrawn

    run(scenario())


def test_the_log_names_the_tool_and_result_but_not_the_input_or_answers(tmp_path, logged):
    stub = answering({"decision": "answer", "answers": {"Which fruit?": "secret-answer"}})

    run(ask(broker_with(stub), make_session(tmp_path), "AskUserQuestion", {**QUESTION, "note": "secret-input"}))

    decided = [attributes for name, _, attributes in events(logged) if name == "terminal.decision"]
    assert [(a["tool"], a["result"]) for a in decided] == [("AskUserQuestion", "answer")]
    assert "secret-answer" not in json.dumps(logged) and "secret-input" not in json.dumps(logged)


@pytest.mark.parametrize("url", ["http://127.0.0.1:8501", "http://localhost:8502/", "http://[::1]:8503"])
def test_a_loopback_backend_url_is_accepted(url):
    assert checked_backend_url(url).startswith("http://")


@pytest.mark.parametrize(
    "url",
    ["https://127.0.0.1:8501", "http://example.com:8501", "http://127.0.0.1", "http://127.0.0.1:8501/x",
     "ftp://127.0.0.1:1", "http://127.0.0.1:99999", 5, None, ""],
)
def test_a_backend_url_that_is_not_local_is_refused(url):
    with pytest.raises(BadBackendUrlError):
        checked_backend_url(url)
