"""The MCP tools: all read-only but `log_checkpoint` and `save_handover`. Each calls the service its dashboard route calls and shapes the result
with the same `schemas` helper, so a tool's output equals the route's JSON.

`register` wraps every tool in one function that logs the call (the event `mcp.tool_call`): see `_with_logging`."""

from __future__ import annotations

import functools
import inspect
import logging
import re
import time
from contextlib import contextmanager
from dataclasses import asdict
from typing import Any, Callable, Iterator, Literal, Optional, TypeVar

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from starlette.requests import Request

from app.core.log_context import log_event
from app.core.security import MCP_KEY_SCOPE_KEY, is_local
from app.schemas.common import SESSION_ID_PATTERN
from app.schemas.follow_ups import NOTE_MAX
from app.schemas.projects import projects_json
from app.schemas.sessions import session_json
from app.schemas.transcripts import SortField, transcript_page_json
from app.services import (
    checkpoint_service,
    follow_up_service,
    handover_service,
    message_service,
    overview_service,
    progress_report_service,
    project_service,
    prompt_service,
    session_service,
    transcript_service,
)
from app.services.errors import ServiceError

MAX_LIMIT = 200
_SESSION_ID = re.compile(SESSION_ID_PATTERN)
READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)

WRITE = ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=False, openWorldHint=False)

_T = TypeVar("_T")

log = logging.getLogger(__name__)

# The `client` of a call from this machine, which has no MCP key.
LOCAL_CLIENT = "local"
# The parameter the wrapper adds, for a tool that does not declare a `Context` of its own.
_CONTEXT_PARAMETER = "ctx"
_MILLISECONDS = 1000


def check_limit(limit: int) -> None:
    if limit > MAX_LIMIT:
        raise ToolError(f"limit is too large: {limit} (the most allowed is {MAX_LIMIT})")
    if limit < 1:
        raise ToolError(f"limit must be at least 1, got {limit}")


def check_offset(offset: int) -> None:
    if offset < 0:
        raise ToolError(f"offset must not be negative, got {offset}")


def check_session_id(session_id: str) -> None:
    if not _SESSION_ID.fullmatch(session_id):
        raise ToolError("session_id is not well-formed: use letters, digits and dashes only (at most 64)")


def _as_tool_error(call: Callable[[], _T]) -> _T:
    """Run a service call, turning its domain errors into messages the client sees."""
    try:
        return call()
    except ServiceError as err:
        raise ToolError(str(err)) from err


def list_projects() -> dict[str, Any]:
    return projects_json(project_service.list_projects())


def list_sessions(
    project: Optional[str] = None,
    branch: Optional[str] = None,
    worktree: Optional[str] = None,
    version: Optional[str] = None,
    q: str = "",
    sort: SortField = "updated_at",
    direction: Literal["asc", "desc"] = "desc",
    limit: int = transcript_service.DEFAULT_PAGE_SIZE,
    offset: int = 0,
) -> dict[str, Any]:
    check_limit(limit)
    check_offset(offset)
    result = transcript_service.list_transcripts(
        q,
        [project] if project else [],
        [version] if version else [],
        [branch] if branch else [],
        [worktree] if worktree else [],
        sort,
        direction == "asc",
        limit,
        offset,
        top_level_only=False,
    )
    return transcript_page_json(result.page, result.live_ids, result.lineage, result.statuses, result.status_counts)


def get_session(session_id: str) -> dict[str, Any]:
    check_session_id(session_id)
    return session_json(_as_tool_error(lambda: session_service.get_session(session_id)))


def read_messages(
    session_id: str,
    offset: int = 0,
    limit: int = message_service.DEFAULT_LIMIT,
    include_tool_results: bool = False,
) -> dict[str, Any]:
    check_session_id(session_id)
    check_offset(offset)
    check_limit(limit)
    page = _as_tool_error(
        lambda: message_service.read_messages(session_id, offset, limit, include_tool_results)
    )
    return {
        "session_id": page.session_id,
        "offset": page.offset,
        "has_more": page.has_more,
        "messages": [
            {key: value for key, value in asdict(message).items() if value is not None}
            for message in page.messages
        ],
    }


def get_overview(
    time_range: str = "All time",
    project: Optional[str] = None,
    group_by: str = "project",
    bucket_minutes: int = overview_service.DEFAULT_BUCKET_MINUTES,
) -> dict[str, Any]:
    return _as_tool_error(
        lambda: overview_service.get_overview(time_range, project, group_by, bucket_minutes)
    )


def list_live_sessions(ctx: Context) -> dict[str, Any]:
    # The caller's locality decides whether pending prompts are shown, as on the Live page; an
    # unreadable request counts as remote.
    request = ctx.request_context.request
    local = isinstance(request, Request) and is_local(request)
    return {"sessions": prompt_service.live_with_prompts(local)}


def get_progress_report(
    time_range: Optional[str] = None,
    months: Optional[list[str]] = None,
    projects: Optional[list[str]] = None,
    include_ongoing: bool = False,
    status: Optional[str] = None,
) -> dict[str, Any]:
    if time_range is not None and months:
        raise ToolError("give time_range or months, not both")
    return _as_tool_error(
        lambda: progress_report_service.get_report(
            time_range, months or (), projects or (), include_ongoing, status=status or "all"
        )
    )


def get_follow_up_trace(number: int) -> dict[str, Any]:
    if number < 1:
        raise ToolError(f"number must be a positive number: {number}")
    return _as_tool_error(lambda: follow_up_service.trace(number))


SESSION_HEADER = "x-ledger-session"


def _writer_of(ctx: Context) -> tuple[bool, Optional[str]]:
    """Who asks to write: whether the caller is on this PC, and the session its header names (when it sends one)."""
    request = ctx.request_context.request
    local = isinstance(request, Request) and is_local(request)
    claimed = request.headers.get(SESSION_HEADER) if isinstance(request, Request) else None
    return local, claimed


def log_checkpoint(ctx: Context, session_id: str, note: str) -> dict[str, Any]:
    check_session_id(session_id)
    local, claimed = _writer_of(ctx)
    saved = _as_tool_error(lambda: checkpoint_service.log_session_note(session_id, note, local, claimed))
    return {"id": saved["id"], "session_id": saved["session_id"], "created_at": saved["created_at"]}


def save_handover(ctx: Context, session_id: str, file_name: str, note: str = "") -> dict[str, Any]:
    check_session_id(session_id)
    local, claimed = _writer_of(ctx)
    if len(note.strip()) > NOTE_MAX:
        raise ToolError(f"A note can be at most {NOTE_MAX} characters")
    return _as_tool_error(
        lambda: handover_service.save_from_session(session_id, file_name, note, local, claimed)
    )


_PROJECT_HELP = "the folder path exactly as list_projects returns it"


def _client_of(ctx: Context) -> str:
    """The ID of the MCP key behind this call (left in the scope by `SecurityMiddleware`), or `local`."""
    scope = getattr(ctx.request_context.request, "scope", None)
    key_id = scope.get(MCP_KEY_SCOPE_KEY) if scope is not None else None
    return key_id or LOCAL_CLIENT


def _log_call(level: int, tool: str, ctx: Context, started: float, **outcome: str) -> None:
    duration_ms = round((time.perf_counter() - started) * _MILLISECONDS, 1)
    log_event(
        log, level, "mcp.tool_call", "MCP tool called",
        tool=tool, client=_client_of(ctx), duration_ms=duration_ms, **outcome,
    )


@contextmanager
def _logged_call(tool: str, ctx: Context) -> Iterator[None]:
    """Log `mcp.tool_call` once when the block ends. Never the arguments, the result or an error's message."""
    started = time.perf_counter()
    try:
        yield
    except Exception as err:
        _log_call(logging.WARNING, tool, ctx, started, result="error", error_type=type(err).__name__)
        raise
    _log_call(logging.INFO, tool, ctx, started, result="ok")


def _with_logging(fn: Callable[..., Any]) -> Callable[..., Any]:
    """`fn` wrapped so every call is logged, with the same name, docs, parameters and schema as `fn`.

    The SDK hands the request's `Context` only to a tool that declares a parameter annotated with it, so the
    wrapper declares one too (`__signature__` and `__annotations__` are what the SDK reads; it leaves a
    `Context` parameter out of the tool's schema). A tool that has its own gets the context passed on; for any
    other the wrapper's `ctx` is used for the log line and dropped. The wrapper is async only when `fn` is, so
    the SDK runs a sync tool on a worker thread as before.
    """
    signature = inspect.signature(fn, eval_str=True)
    parameters = list(signature.parameters.values())
    declared = next((parameter.name for parameter in parameters if parameter.annotation is Context), None)
    context_name = declared or _CONTEXT_PARAMETER
    if declared is None:
        parameters.append(inspect.Parameter(context_name, inspect.Parameter.KEYWORD_ONLY, annotation=Context))

    if inspect.iscoroutinefunction(fn):
        @functools.wraps(fn)
        async def wrapper(**kwargs: Any) -> Any:
            ctx = kwargs[context_name] if declared else kwargs.pop(context_name)
            with _logged_call(fn.__name__, ctx):
                return await fn(**kwargs)
    else:
        @functools.wraps(fn)
        def wrapper(**kwargs: Any) -> Any:
            ctx = kwargs[context_name] if declared else kwargs.pop(context_name)
            with _logged_call(fn.__name__, ctx):
                return fn(**kwargs)

    wrapper.__signature__ = signature.replace(parameters=parameters)  # type: ignore[attr-defined]
    annotations = {p.name: p.annotation for p in parameters if p.annotation is not inspect.Parameter.empty}
    if signature.return_annotation is not inspect.Signature.empty:
        annotations["return"] = signature.return_annotation
    wrapper.__annotations__ = annotations
    return wrapper


def register(server: MCPServer) -> None:
    """Add every tool to `server`."""
    ranges = ", ".join(f"'{name}'" for name in overview_service.TIME_RANGES)
    groups = ", ".join(f"'{name}'" for name in overview_service.GROUP_KEYS)
    sizes = " or ".join(str(size) for size in overview_service.BUCKET_SIZES)

    def add(fn: Callable[..., Any], description: str, annotations: ToolAnnotations = READ_ONLY) -> None:
        server.tool(name=fn.__name__, description=description, annotations=annotations)(_with_logging(fn))

    add(list_projects, (
        "List every project Claude Code has run in, with the figures the Projects page shows: path, name, "
        "last session id, last version, last cost, last start time, last duration, lines added and removed, "
        "and its MCP servers. Takes no parameters."
    ))
    add(list_sessions, (
        "List recorded sessions, newest first by default, with the total number that match. Optional "
        f"filters: project ({_PROJECT_HELP}), branch (git branch), worktree, version (Claude Code "
        "version) and q (text search). sort is a session field such as updated_at, started_at, cost or "
        "message_count; direction is 'asc' or 'desc'. Every session is listed, child sessions included, each "
        "with its parent_session_id (null for a top-level session). Paged by offset (from 0) and limit (1 to "
        f"{MAX_LIMIT}); a larger limit is an error."
    ))
    add(get_session, (
        "Get one session's summary and details (the dashboard's session detail): title, first prompt, "
        "cost, context use and breakdown, plus its parent session, its subagents (with type, model, times and "
        "estimated cost) and its child sessions. Parameter session_id: letters, digits and dashes only, as "
        "list_sessions returns it. An unknown or malformed id is an error."
    ))
    add(read_messages, (
        "Read a session's conversation in order: the text the user typed and the text Claude replied "
        "with. Tool calls, tool results and thinking are left out unless include_tool_results is true, "
        "which adds each tool call (name and input) and each tool result in its place. A text, input or "
        f"result longer than {message_service.MAX_FIELD_CHARS} characters is cut and marked truncated. Parameters: "
        f"session_id; offset (from 0) and limit (1 to {MAX_LIMIT}, default {message_service.DEFAULT_LIMIT}). "
        "The reply says has_more when later messages follow. An unknown session, or one whose transcript "
        "file is gone, is an error."
    ))
    add(get_overview, (
        "Get the Overview page's stats: totals and chart series. Optional parameters: time_range, one of "
        f"{ranges} (default 'All time'); project ({_PROJECT_HELP}), to count only that "
        f"project; group_by, one of {groups} (default 'project'); bucket_minutes, {sizes} (the size of "
        "the activity blocks)."
    ))
    add(list_live_sessions, (
        "List the Claude Code sessions running now, with the state the Live page shows for each: status "
        "(one of working, working-in-background, needs-you, your-turn, handed-over, ended; absent when the "
        "registry word is not one the Ledger knows), "
        "status_label, status_raw (the registry word), waiting_for, quiet_minutes (set when a working "
        "session's transcripts have been silent past the Quiet threshold), title, context size and any "
        "pending permission prompt. Takes no parameters."
    ))
    add(get_progress_report, (
        "Get the progress report: the tasks completed (sessions that ended or were handed over) per project, "
        "each with its time, title, why it started and its pull request, as Markdown ready to paste into a "
        "report, plus the same data as a list. Parameters: time_range, one of 'day', 'week' (the default) or "
        "'month', counted back from now; or months, a list of 'YYYY-MM' (they replace time_range; give one or "
        "the other); projects, project names as list_sessions shows them, to keep only those; include_ongoing (default false) to add a Still going list; "
        "status (optional), one of 'all' (the default), 'ongoing' (working, working-in-background, needs-you, your-turn), "
        "'handed-over' or 'ended' ('completed' is accepted as 'ended'). The "
        "'markdown' field is the same text the dashboard's Copy as text gives."
    ))
    add(get_follow_up_trace, (
        "Follow where a follow-up went: one thing the user flagged to come back to (a Fix later, a Bookmark or a "
        "Handover). It returns the follow-up (number, kind, title, status Waiting, Picked up or Done, project and "
        "its linked issues, without their titles), "
        "the session that continues it, and its steps oldest first: flagged, handover "
        "written, picked up, linked by hand, suggestion declined, marked done and reopened, each with its time, how it was found, "
        "session id, session title and handover file name; plus the same facts as text in 'markdown'. It returns no "
        "handover text and changes nothing. Parameter number: the follow-up's number, the <n> of FU-<n>. An "
        "unknown number is an error. Proposed tool: the shape may change."
    ))
    add(log_checkpoint, (
        "Add a short note about your own session's progress to its Timeline card, shown as 'Note from the "
        "session'. Parameters: session_id (your own session's id) and note (what is done, what is next; at "
        f"most {checkpoint_service.NOTE_LIMIT} characters). A session can only write its own: the call is an error "
        "from a remote device, for a session that is not running now, or when the X-Ledger-Session header "
        "names another session."
    ), WRITE)
    add(save_handover, (
        "Save the handover file you wrote for your own session, so it shows in the Ledger's Follow-ups. Write "
        "the file first, directly in your project's memory folder, then give its name. Parameters: session_id "
        "(your own session's id), file_name (the bare name, handover-....md; a path is an error; at most "
        f"{handover_service.MAX_HANDOVER_CHARS} characters of UTF-8 text) and note (optional, the user's own "
        "note). Returns the follow-up's number and title. No Claude run is started. Saving again while that "
        "follow-up is Waiting updates it. A session can only save its own: the call is an error from a remote "
        "device, for a session that is not running now, or when the X-Ledger-Session header names another session."
    ), WRITE)
