"""The host's `can_use_tool`: each permission request or question of a portal session goes to the backend.

The backend's prompt store holds the request until a person (or auto-approve) answers, so the POST stays
open for as long as it takes. This module turns the answer into the SDK's allow or deny. It never
raises into the SDK: whatever goes wrong becomes a deny with a short generic message. Logs carry the
operation, ids, tool name, result and timing, never tool input or answers.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import TYPE_CHECKING, Any, Callable, Optional
from urllib.parse import quote, urlsplit

import httpx
from claude_agent_sdk import CanUseTool, PermissionResult, PermissionResultAllow, PermissionResultDeny, ToolPermissionContext

from app.core.log_context import log_event

if TYPE_CHECKING:
    from app.terminal_host.sessions import Session

log = logging.getLogger(__name__)

# `result` values of terminal.decision that mean the question never reached the user: logged as warnings.
UNANSWERED = frozenset({"no_backend", "backend_error"})

QUESTION_TOOL = "AskUserQuestion"
PLAN_TOOL = "ExitPlanMode"
CONNECT_TIMEOUT_SECONDS = 5.0
LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
# The route refuses a non-GET request without this header (see api/app/core/security.py).
REQUEST_HEADERS = {"X-Requested-With": "ledger"}
LABEL_SEPARATOR = ", "  # a multi-select answer is one string of the chosen labels (design: Risks)

DENY_UNAVAILABLE = "The Ledger could not be asked about this request, so it was denied."
DENY_NO_ANSWER = "The request was withdrawn before anyone answered, so it was denied."
DENY_UNKNOWN_ANSWER = "The Ledger gave an answer this session does not understand, so the request was denied."
DENY_DEFAULT = "Denied from the Ledger"


class BadBackendUrlError(ValueError):
    """A control request named a backend URL that is not a plain loopback http URL."""


def checked_backend_url(raw: object) -> str:
    """The base URL to keep, or `BadBackendUrlError`. The host sends tool input to it, so it must be local."""
    if not isinstance(raw, str):
        raise BadBackendUrlError("`backend_url` must be a string")
    parts = urlsplit(raw)
    try:
        port = parts.port
    except ValueError as err:
        raise BadBackendUrlError("`backend_url` has an invalid port") from err
    if parts.scheme != "http" or parts.hostname not in LOCAL_HOSTS or port is None or parts.path not in ("", "/"):
        raise BadBackendUrlError("`backend_url` must be a loopback http URL such as http://127.0.0.1:8501")
    host = f"[{parts.hostname}]" if ":" in (parts.hostname or "") else parts.hostname
    return f"http://{host}:{port}"


class DecisionBroker:
    """Holds the backend's base URL (the latest one a control request carried) and builds each session's
    `can_use_tool`. `transport` lets tests put a stub backend behind the HTTP client."""

    def __init__(self, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self._transport = transport
        self._backend_url: Optional[str] = None
        self._held: dict[str, set[asyncio.Future]] = {}

    @property
    def backend_url(self) -> Optional[str]:
        return self._backend_url

    def set_backend_url(self, url: str) -> None:
        self._backend_url = url

    def factory_for(self, session: "Session") -> CanUseTool:
        """The `can_use_tool` of one session; also gives the session a way to withdraw its held prompts."""
        session.cancel_decisions = lambda: self.cancel_session(session.id)

        async def can_use_tool(tool_name: str, tool_input: dict[str, Any], context: ToolPermissionContext) -> PermissionResult:
            return await self._decide(session, tool_name, tool_input, context)

        return can_use_tool

    def cancel_session(self, portal_id: str) -> None:
        """Cancel every POST this session holds, so the backend sees the disconnect and withdraws the prompt."""
        for held in list(self._held.get(portal_id, ())):
            held.cancel()

    async def _decide(
        self, session: "Session", tool_name: str, tool_input: dict[str, Any], context: ToolPermissionContext
    ) -> PermissionResult:
        started = time.monotonic()
        result, outcome = await self._ask(session, tool_name, tool_input, context)
        # The tool's name only: its input can hold a command, a path or a secret.
        log_event(
            log, logging.WARNING if outcome in UNANSWERED else logging.INFO, "terminal.decision",
            "A permission question was decided",
            session=session.id, claude_session=session.claude_session_id, tool=tool_name, result=outcome,
            duration_ms=int((time.monotonic() - started) * 1000),
        )
        return result

    async def _ask(
        self, session: "Session", tool_name: str, tool_input: dict[str, Any], context: ToolPermissionContext
    ) -> tuple[PermissionResult, str]:
        claude_id = session.claude_session_id  # read now: it is unknown before init and changes on /clear
        if self._backend_url is None or not claude_id:
            return PermissionResultDeny(message=DENY_UNAVAILABLE), "no_backend"
        url = f"{self._backend_url}/api/sessions/{quote(claude_id, safe='')}/decisions"
        body = {"tool_name": tool_name, "tool_input": tool_input, "portal": True}
        post = asyncio.ensure_future(self._post(url, body))
        held = self._held.setdefault(session.id, set())
        held.add(post)
        try:
            answer = await post
        except asyncio.CancelledError:
            if not post.cancelled() or _current_task_cancelling():
                post.cancel()  # the SDK abandoned this call: stop waiting on the backend too
                raise
            return PermissionResultDeny(message=DENY_NO_ANSWER), "withdrawn"  # cancelled by the session
        except (httpx.HTTPError, ValueError) as err:
            log_event(
                log, logging.WARNING, "terminal.decision_post_failed", "The backend could not be asked a permission question",
                session=session.id, error_type=type(err).__name__,
            )
            return PermissionResultDeny(message=DENY_UNAVAILABLE), "backend_error"
        finally:
            held.discard(post)
            if not held:
                self._held.pop(session.id, None)
        return _map_answer(answer, tool_name, tool_input, context)

    async def _post(self, url: str, body: dict[str, Any]) -> Any:
        # No read timeout: the backend holds the request until someone answers. A dead backend still
        # fails fast, on the connect.
        timeout = httpx.Timeout(None, connect=CONNECT_TIMEOUT_SECONDS)
        async with httpx.AsyncClient(timeout=timeout, transport=self._transport) as client:
            response = await client.post(url, json=body, headers=REQUEST_HEADERS)
            response.raise_for_status()
            return response.json()


def _current_task_cancelling() -> bool:
    task = asyncio.current_task()
    return task is not None and task.cancelling() > 0


def _map_answer(
    answer: Any, tool_name: str, tool_input: dict[str, Any], context: ToolPermissionContext
) -> tuple[PermissionResult, str]:
    """The SDK result for the backend's answer body, and a short outcome word for the log."""
    decision = answer.get("decision") if isinstance(answer, dict) else None
    if decision is None:
        return PermissionResultDeny(message=DENY_NO_ANSWER), "no_answer"
    if decision == "allow":
        return _allow(answer, context)
    if decision == "deny":
        return PermissionResultDeny(message=_reason(answer)), "deny"
    if decision == "answer" and tool_name == QUESTION_TOOL:
        answers = _question_answers(answer.get("answers"))
        if answers is not None:
            return PermissionResultAllow(updated_input={**tool_input, "answers": answers}), "answer"
    return PermissionResultDeny(message=DENY_UNKNOWN_ANSWER), "unknown_answer"


def _allow(answer: dict[str, Any], context: ToolPermissionContext) -> tuple[PermissionResult, str]:
    if answer.get("always") is True and context.suggestions:
        return PermissionResultAllow(updated_permissions=list(context.suggestions)), "always_allow"
    return PermissionResultAllow(), "allow"


def _reason(answer: dict[str, Any]) -> str:
    reason = answer.get("reason")
    return reason if isinstance(reason, str) and reason.strip() else DENY_DEFAULT


def _question_answers(raw: object) -> Optional[dict[str, str]]:
    """Each answer as one string; a list of chosen labels is joined. None when the shape is wrong."""
    if not isinstance(raw, dict) or not raw:
        return None
    answers: dict[str, str] = {}
    for question, value in raw.items():
        if isinstance(value, list) and value and all(isinstance(item, str) for item in value):
            value = LABEL_SEPARATOR.join(value)
        if not isinstance(question, str) or not isinstance(value, str):
            return None
        answers[question] = value
    return answers
