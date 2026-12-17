"""Portal terminals: who may use them, starting and ending sessions, and the WebSocket tickets.

The sessions themselves live in the session host process; `deps.terminal_host` is the client for it.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Any, Callable, Iterator, Optional
from urllib.parse import urlsplit

from websockets.asyncio.client import ClientConnection

from app import deps
from app.core.log_context import log_event
from app.core.terminal_host import (
    DEFAULT_COLS,
    DEFAULT_ROWS,
    MODE_NEW,
    MODE_RESUME,
    PC_ONLY_PERMISSION_MODES,
    PERMISSION_MODES,
)
from app.domain import start_targets
from app.domain.new_worktree import NewWorktree
from app.domain.start_targets import MODE_CONTINUE, StartTarget
from app.domain.terminal_connections import Connection
from app.domain.terminal_tickets import LOCAL_BOUND
from app.infra import git_changes, git_diff
from app.infra.terminal_host_client import (
    TerminalHostError,
    TerminalHostOutdatedError,
    TerminalHostUnavailableError,
    TerminalSessionLimitError,
    TerminalSessionNotFoundError,
    TerminalSpawnFailedError,
)
from app.repositories import claude_transcripts, session_log_store as store
from app.services import device_service, message_service, settings_service, terminal_target_service
from app.services.errors import (
    REASON_FOLDER_MISSING,
    REASON_LIMIT,
    Conflict,
    Forbidden,
    InvalidInput,
    NotFound,
    OperationFailed,
    RunningElsewhere,
    ServiceError,
    Unavailable,
    with_reason,
)

logger = logging.getLogger(__name__)

STATUS_RUNNING = "running"
STATUS_EXITED = "exited"
ORIGIN_PORTAL = "portal"
ORIGIN_TERMINAL = "terminal"

STATE_IN_PORTAL = "in_portal"
STATE_RUNNING_ELSEWHERE = "running_elsewhere"
STATE_ENDED = "ended"

CHANGES_CACHE_SECONDS = 15
# Folder -> (time it was read, changes). The clock is replaceable so tests can move time.
_changes_cache: dict[str, tuple[float, Optional[dict[str, int]]]] = {}
_changes_clock: Callable[[], float] = time.monotonic


def authorize(local: bool, device_credential: Optional[str]) -> str:
    """Who is calling: `local`, or the paired device's id. Another device needs a live device
    credential and Remote mode ready; the token already passed in the middleware."""
    if local:
        return LOCAL_BOUND
    if not deps.decisions.remote_mode_enabled():
        raise Forbidden("Remote mode is not ready")
    device_id = device_service.resolve_credential(device_credential)
    if device_id is None:
        raise Forbidden("this device is not paired or has not proven its key")
    return device_id


FOLDER_MISSING_MESSAGE = "That folder no longer exists."
PC_ONLY_START_MESSAGE = "Only the PC running the Ledger can start a session in Auto-approve mode."


def _limit_message(max_running: int, running: int) -> str:
    return (
        f"{running} of {max_running} portal sessions are running. "
        "The limit is set in Settings, under Terminals."
    )


@contextmanager
def _host_errors() -> Iterator[None]:
    try:
        yield
    except TerminalHostOutdatedError as err:
        raise Conflict(str(err)) from err
    except TerminalSessionNotFoundError as err:
        raise NotFound("no such terminal session") from err
    except TerminalSpawnFailedError as err:
        raise OperationFailed(f"could not start Claude Code: {err}") from err
    except TerminalHostUnavailableError as err:
        raise Unavailable(str(err)) from err
    except TerminalHostError as err:
        raise OperationFailed(str(err)) from err


def list_targets() -> list[tuple[StartTarget, bool]]:
    """Each start target with whether a live session already runs in its folder (the Continue warning)."""
    live_folders = deps.live.live_cwds()
    return [
        (target, start_targets.has_live_session(target, live_folders))
        for target in terminal_target_service.list_targets()
    ]


async def list_sessions() -> list[dict[str, Any]]:
    with _host_errors():
        return await deps.terminal_host.list_sessions()


async def list_with_counts() -> dict[str, Any]:
    """The Terminals list with how many portal sessions run and the limit. `running` is counted the way the
    refusal counts: portal sessions whose status is running, from the same host answer the rows use."""
    portal = await list_sessions()
    running = sum(1 for s in portal if s.get("status") == STATUS_RUNNING)
    return {"sessions": await list_all_sessions(portal), "running": running,
            "max_running": settings_service.get_terminal_max_sessions()}


async def list_all_sessions(portal: Optional[list[dict[str, Any]]] = None) -> list[dict[str, Any]]:
    """Every row of the Terminals list: portal sessions, then live sessions no portal terminal runs
    (started in the user's own console), then recently ended ones from the session memory.

    A portal session wins: a live or remembered session it runs is not listed again. Portal rows keep
    their fields (including `permission_mode`) and gain `origin`, `session_id` (the Claude session it runs:
    its `claude_session_id`, or None while that is not known yet), `folder_exists` and `folder_missing`.
    Terminal rows carry no exit code. Every row gains `changes`: `{files, added, removed}` of the folder's
    uncommitted changes, or None when they are unknown (see `_changes_for`).
    """
    if portal is None:
        portal = await list_sessions()
    live_items = await asyncio.to_thread(deps.live.get)
    links = await link_terminals(live_items, portal)
    rows = [await _portal_row(s) for s in portal]
    portal_ids = {s["id"] for s in portal} | {s["claude_session_id"] for s in portal if s.get("claude_session_id")}
    for item in live_items:
        if item["session_id"] in links:
            continue
        folder = await asyncio.to_thread(deps.live.cwd_for, item["session_id"])
        rows.append(_terminal_row(item["session_id"], item["project"], STATUS_RUNNING, item["started_at"], None, folder,
                                  await _changes_for(folder)))
    live_ids = {item["session_id"] for item in live_items}
    for gone in deps.session_memory.ended():
        if gone.terminal_id is not None or gone.session_id in portal_ids or gone.session_id in live_ids:
            continue
        rows.append(_terminal_row(gone.session_id, gone.label, STATUS_EXITED, gone.started_at,
                                  gone.ended_at.isoformat(), gone.folder, await _changes_for(gone.folder)))
    return rows


async def _portal_row(session: dict[str, Any]) -> dict[str, Any]:
    """A portal session as a list row. `folder_missing` is true when the host's latched flag says so (a running
    session keeps the deleted folder) or when the live folder check finds it gone, which also covers a session
    nobody is watching and a host that does not send the flag."""
    folder_exists = _folder_exists(session.get("cwd"))
    return {**session, "origin": ORIGIN_PORTAL, "session_id": session.get("claude_session_id"),
            "folder_exists": folder_exists, "folder_missing": bool(session.get("folder_missing")) or not folder_exists,
            "changes": await _changes_for(session.get("cwd"))}


def _terminal_row(
    session_id: str, label: str, status: str, started_at: Optional[str], ended_at: Optional[str],
    folder: Optional[str], changes: Optional[dict[str, int]],
) -> dict[str, Any]:
    return {"id": session_id, "origin": ORIGIN_TERMINAL, "session_id": session_id, "label": label,
            "status": status, "started_at": started_at, "ended_at": ended_at, "folder_exists": _folder_exists(folder),
            "changes": changes, "model": None, "task_count": 0}


def _folder_exists(folder: Optional[str]) -> bool:
    return bool(folder) and Path(folder).is_dir()


async def _changes_for(folder: Optional[str]) -> Optional[dict[str, int]]:
    """`{files, added, removed}` for the folder's uncommitted changes, or None for an unknown folder, a
    folder that is not a git work tree, or a git failure (never an error). A clean tree is all zeros.

    Each folder's answer, a failure included, is kept for `CHANGES_CACHE_SECONDS`, so the list poll runs
    git at most once per folder in that time."""
    if not folder or not _folder_exists(folder):
        return None
    now = _changes_clock()
    cached = _changes_cache.get(folder)
    if cached is not None and now - cached[0] < CHANGES_CACHE_SECONDS:
        return cached[1]
    stat = await asyncio.to_thread(git_diff.diff_stat, folder)
    changes = asdict(stat) if stat is not None else None
    _changes_cache[folder] = (now, changes)
    return changes


async def start_session(
    target_id: str,
    caller: str,
    cols: int = DEFAULT_COLS,
    rows: int = DEFAULT_ROWS,
    mode: str = MODE_NEW,
    new_worktree: Optional[NewWorktree] = None,
    permission_mode: Optional[str] = None,
) -> dict[str, Any]:
    """Start a session in the offered target: a new one, or (`mode` continue) the folder's most recent
    session, resumed by its id. With `new_worktree`, the target is a project: the worktree is created
    first and the session starts in it. A failed start keeps the worktree and names its path.

    `permission_mode` is the mode the session begins in (omitted means the host's default). A mode that
    skips every question is refused for any caller but the PC, before a worktree or a process exists."""
    if permission_mode is not None and permission_mode not in PERMISSION_MODES:
        raise InvalidInput("permission_mode must be one of: " + ", ".join(PERMISSION_MODES))
    if permission_mode in PC_ONLY_PERMISSION_MODES and caller != LOCAL_BOUND:
        raise Forbidden(PC_ONLY_START_MESSAGE)
    if new_worktree is None:
        target = terminal_target_service.resolve_target(target_id)
        if target is None:
            raise NotFound("no such start target")
        return await _begin(target, caller, cols, rows, mode, permission_mode)
    await _refuse_at_limit()  # before the worktree exists: a limit refusal must leave no folder behind
    target = await asyncio.to_thread(terminal_target_service.create_worktree, target_id, new_worktree)
    try:
        return await _begin(target, caller, cols, rows, mode, permission_mode)
    except ServiceError as err:
        # Not rebuilt or copy.copy'd: both call the constructor, whose arguments differ per error class.
        kept = type(err).__new__(type(err))
        kept.__dict__.update(err.__dict__)
        kept.args = (f"{err} The new worktree was kept at {target.path}.",)
        raise kept from err


async def start_seeded(
    target_id: str, text: str, caller: str, cols: int = DEFAULT_COLS, rows: int = DEFAULT_ROWS,
    new_worktree: Optional[NewWorktree] = None,
) -> dict[str, Any]:
    """Start a new session as `start_session` does, then send `text` as its first message. The returned
    row gains `seeded`: whether the text reached it (False means the session runs but is empty)."""
    session = await start_session(target_id, caller, cols, rows, MODE_NEW, new_worktree)
    return {**session, "seeded": await _seed(session["id"], text)}


def _folder_missing(folder: str) -> bool:
    return not Path(folder).is_dir()


async def _running_count() -> int:
    """Running portal sessions, counted the way the list counts."""
    return sum(1 for s in await list_sessions() if s.get("status") == STATUS_RUNNING)


async def _limit_error(max_running: int) -> Conflict:
    """The 409 for a start at the limit."""
    running = await _running_count()
    return with_reason(Conflict(_limit_message(max_running, max(running, max_running))), REASON_LIMIT)


async def _refuse_at_limit() -> None:
    """Raise the limit error when the portal already runs as many sessions as the setting allows."""
    max_running = settings_service.get_terminal_max_sessions()
    if await _running_count() >= max_running:
        raise await _limit_error(max_running)


async def _require_folder(target: StartTarget) -> None:
    """Refuse a start in a folder that is gone, before the host is called: the host's own answer for it is
    a generic spawn failure, which a page cannot tell from any other."""
    if await asyncio.to_thread(_folder_missing, target.path):
        raise with_reason(InvalidInput(FOLDER_MISSING_MESSAGE), REASON_FOLDER_MISSING)


async def _begin(
    target: StartTarget, caller: str, cols: int, rows: int, mode: str, permission_mode: Optional[str] = None
) -> dict[str, Any]:
    await _require_folder(target)
    if mode != MODE_CONTINUE:
        return await _start_in(target, caller, cols, rows, MODE_NEW, permission_mode=permission_mode)
    session_id = await asyncio.to_thread(_latest_session_in, target.path)
    if session_id is None:
        raise NotFound("this folder has no previous session to continue: start a new one")
    return await _resume_target(target, session_id, caller, cols, rows, permission_mode)


def _latest_session_in(folder: str) -> Optional[str]:
    """The id of the folder's most recent session: its newest transcript, else a live session that has
    no transcript yet."""
    key = start_targets.path_key(folder)
    for transcript in claude_transcripts.load_transcripts():  # newest-updated first
        if transcript.cwd and start_targets.path_key(transcript.cwd) == key:
            return transcript.session_id
    for item in deps.live.get():
        cwd = deps.live.cwd_for(item["session_id"])
        if cwd and start_targets.path_key(cwd) == key:
            return item["session_id"]
    return None


async def _listed_target_of(session_id: str, folder: Optional[str] = None) -> tuple[str, StartTarget]:
    """The session's folder and the listed target that holds it. The folder is `folder` when the caller already
    has it from the server's own records, else the recorded folder of the Claude session `session_id`.
    404 for an unknown session, 403 for a folder outside every listed project."""
    folder = folder or await asyncio.to_thread(_recorded_folder, session_id)
    if folder is None:
        raise NotFound("unknown session")
    target = start_targets.containing_target(terminal_target_service.list_targets(), folder)
    if target is None:
        raise Forbidden("the session's folder is not a listed project or one of its worktrees")
    return folder, target


async def start_fresh(
    session_id: str, caller: str, cols: int = DEFAULT_COLS, rows: int = DEFAULT_ROWS
) -> dict[str, Any]:
    """Open a new, empty session in the project that holds the recorded folder of `session_id` (a portal id or
    a Claude session id), for a session whose own folder was removed. The folder comes from the server's records, never the client. A new Claude session,
    no resume, the default permission mode, under the running limit; the old session is not touched.
    Refused with 403 outside the listed projects and with 422 `folder_missing` when the project folder is gone too."""
    portal = next((s for s in await list_sessions() if session_id in (s.get("id"), s.get("claude_session_id"))), None)
    try:
        _, target = await _listed_target_of(session_id, portal.get("cwd") if portal else None)
    except Forbidden:
        # A project whose folder is gone is not a target, so it lands here; it is 422, not 403.
        folder = portal.get("cwd") if portal else await asyncio.to_thread(_recorded_folder, session_id)
        if folder and terminal_target_service.is_in_known_project(folder):
            raise with_reason(InvalidInput(FOLDER_MISSING_MESSAGE), REASON_FOLDER_MISSING) from None
        raise
    await _require_folder(target)
    return await _start_in(target, caller, cols, rows, MODE_NEW)


async def resume_session(
    session_id: str, caller: str, cols: int = DEFAULT_COLS, rows: int = DEFAULT_ROWS
) -> dict[str, Any]:
    """Open `session_id` in the portal: the portal session that already runs it, else a new one that
    resumes it by its id in the exact folder it ran in.

    The folder comes from the server's own records, never the client. It must equal or sit inside a
    current start target; the session is guarded by that target's root. Refused with `RunningElsewhere`
    (409) while a process the portal did not start runs the session."""
    existing = await _portal_session_for(session_id)
    if existing is not None:
        return existing
    folder, target = await _listed_target_of(session_id)
    exact = StartTarget(
        id=start_targets.target_id(folder), path=start_targets.normalize_path(folder), label=target.label,
        kind=target.kind, project_path=target.project_path, guard_root=target.guard_root,
    )
    return await _resume_target(exact, session_id, caller, cols, rows)


SEED_TEMPLATE = (
    "You are continuing work from an earlier session that went quiet. Its handover note follows. Read it, "
    "then carry on from its Next step. Do not decide anything listed under Open decisions without asking me.\n\n"
    "{handover}"
)


async def resume_from_handover(
    session_id: str, caller: str, cols: int = DEFAULT_COLS, rows: int = DEFAULT_ROWS
) -> dict[str, Any]:
    """Start a fresh session in the folder (so the branch) `session_id` ran in and send it that session's
    latest handover as its first message. Unlike `resume_session` it starts a new conversation, so it also
    works while the old session still runs. The folder comes from the server's records, never the client;
    it must equal or sit inside a current start target, which guards the new session. The returned session
    row gains `seeded`: whether the handover reached it (False means the session runs but is empty)."""
    handover = await asyncio.to_thread(store.latest_handover, session_id)
    if handover is None:
        raise NotFound("this session has no handover")
    folder = await asyncio.to_thread(_recorded_folder, session_id)
    if folder is None:
        raise NotFound("unknown session")
    target = start_targets.containing_target(terminal_target_service.list_targets(), folder)
    if target is None:
        raise Forbidden("the session's folder is not a listed project or one of its worktrees")
    if not Path(folder).is_dir():
        raise InvalidInput("the session's folder no longer exists")
    exact = StartTarget(
        id=start_targets.target_id(folder), path=start_targets.normalize_path(folder), label=target.label,
        kind=target.kind, project_path=target.project_path, guard_root=target.guard_root,
    )
    session = await _start_in(exact, caller, cols, rows, MODE_NEW)
    seeded = await _seed(session["id"], SEED_TEMPLATE.format(handover=handover["text"]))
    log_event(
        logger, logging.INFO, "terminal.resume_from_handover", "A session was started from a handover",
        session=session.get("id"), seeded=seeded,
    )
    return {**session, "seeded": seeded}


async def _seed(portal_id: str, text: str) -> bool:
    """Send `text` as the new session's first message over an attach connection. False when it did not go."""
    try:
        connection = await deps.terminal_host.attach(portal_id)
    except TerminalHostError:
        return False
    try:
        await connection.send(json.dumps({"type": "send", "text": text}))
        return True
    except Exception:  # a closed socket or a host that refused: the session still runs
        return False
    finally:
        await connection.close()


async def _resume_target(
    target: StartTarget, session_id: str, caller: str, cols: int, rows: int, permission_mode: Optional[str] = None
) -> dict[str, Any]:
    """The one path every resume and continue takes: the portal's own session if it runs this one,
    refuse while another process runs it, else start it by id under the limit."""
    existing = await _portal_session_for(session_id)
    if existing is not None:
        return existing
    await _require_folder(target)
    if await asyncio.to_thread(deps.live.is_live_now, session_id):
        raise RunningElsewhere("this session runs in a terminal outside the portal: exit it there first", session_id)
    return await _start_in(
        target, caller, cols, rows, MODE_RESUME, resume_id=session_id, permission_mode=permission_mode
    )


async def _portal_session_for(session_id: str) -> Optional[dict[str, Any]]:
    """The running portal session that runs this Claude session, or None."""
    for session in await list_sessions():
        if session.get("status") == STATUS_RUNNING and session.get("claude_session_id") == session_id:
            return session
    return None


async def session_state(session_id: str) -> dict[str, Any]:
    """Where a session runs, for the dialog that guides a resume: `in_portal` (with `portal_id`),
    `running_elsewhere` (a live process the portal did not start) or `ended`. A registry file whose
    process is dead counts as ended. Also its folder (None when unknown), whether that folder exists,
    and the portal's count and limit."""
    portal = await list_sessions()
    running = [s for s in portal if s.get("status") == STATUS_RUNNING]
    in_portal = next((s for s in running if s.get("claude_session_id") == session_id), None)
    folder = await asyncio.to_thread(_recorded_folder, session_id)
    state: dict[str, Any] = {"state": STATE_ENDED}
    if in_portal is not None:
        state = {"state": STATE_IN_PORTAL, "portal_id": in_portal["id"]}
    elif await asyncio.to_thread(deps.live.is_live_now, session_id):
        state = {"state": STATE_RUNNING_ELSEWHERE}
    return {**state, "folder": folder, "folder_exists": _folder_exists(folder), "running": len(running),
            "max_running": settings_service.get_terminal_max_sessions()}


def _recorded_folder(session_id: str) -> Optional[str]:
    """Where a session ran: the live registry, else the remembered ended sessions, else its transcript."""
    live_cwd = deps.live.cwd_for(session_id)
    if live_cwd:
        return live_cwd
    remembered = next((s for s in deps.session_memory.ended() if s.session_id == session_id), None)
    if remembered is not None and remembered.folder:
        return remembered.folder
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    return transcript.cwd if transcript and transcript.cwd else None


async def _start_in(
    target: StartTarget, caller: str, cols: int, rows: int, mode: str, resume_id: Optional[str] = None,
    permission_mode: Optional[str] = None,
) -> dict[str, Any]:
    folders = [folder.path for folder in settings_service.get_worktree_folders()]
    mapping = {
        "target_id": target.id, "path": target.path, "guard_root": target.guard_root, "label": target.label,
        "worktree": start_targets.worktree_name(target, folders),
    }
    max_running = settings_service.get_terminal_max_sessions()
    # The baseline of the Changes tab: the folder's HEAD now. None (no repo, no commit, git failed) still starts.
    base_commit = await asyncio.to_thread(git_changes.rev_parse_head, target.path)
    with _host_errors():
        try:
            session = await deps.terminal_host.start(
                mapping, caller, cols, rows, mode, resume_id, max_running, permission_mode, base_commit
            )
        except TerminalSessionLimitError as err:
            raise await _limit_error(max_running) from err
    log_event(
        logger, logging.INFO, "terminal.start", "A terminal session was started",
        session=session.get("id"), target=target.id, mode=mode, caller=caller,
    )
    return session


async def end_session(session_id: str, caller: str) -> dict[str, Any]:
    with _host_errors():
        session = await deps.terminal_host.end(session_id)
    log_event(logger, logging.INFO, "terminal.end", "A terminal session was ended", session=session_id, caller=caller)
    return session


async def task_output(session_id: str, task_id: str) -> dict[str, Any]:
    """The output of one listed task of a portal session: `{text, truncated, source}`. 404 for an unknown
    session or a task the session does not list. The log line holds ids, source and size, never the text."""
    try:
        with _host_errors():
            reply = await deps.terminal_host.task_output(session_id, task_id)
    except NotFound as err:
        raise NotFound("no such terminal session or task") from err
    output = {"text": reply["text"], "truncated": reply["truncated"], "source": reply["source"]}
    log_event(
        logger, logging.INFO, "terminal.task_output", "A task's output was read",
        session=session_id, task=task_id, source=output["source"], size=len(output["text"]),
        truncated=output["truncated"],
    )
    return output


async def history(portal_id: str, before: Optional[int], limit: int) -> message_service.HistoryPage:
    """A page of the saved conversation of a portal session, newest first by page. 404 for an unknown
    portal id or one whose Claude session id is not known yet. A transcript not written yet is an empty page."""
    session = next((s for s in await list_sessions() if s.get("id") == portal_id), None)
    claude_session_id = session.get("claude_session_id") if session else None
    if not claude_session_id:
        raise NotFound("no such terminal session, or its conversation has not started")
    try:
        return await asyncio.to_thread(message_service.read_newest, claude_session_id, before, limit)
    except NotFound:
        return message_service.HistoryPage([], None)


REASON_NOT_A_REPOSITORY = "not_a_repository"
REASON_NO_BASELINE = "no_baseline"
REASON_GIT_FAILED = "git_failed"
BASE_COMMIT_SHORT_LENGTH = 7


async def _changes_target(portal_id: str) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """`(folder, base, reason)` for a portal session's changes. 404 for an unknown id. `reason` is set when the
    changes cannot be read: the folder is gone, there is no starting commit, or the folder is not a work tree."""
    session = next((s for s in await list_sessions() if s.get("id") == portal_id), None)
    if session is None:
        raise NotFound("no such terminal session")
    folder = session.get("cwd")
    base = session.get("base_commit")
    if not folder or await asyncio.to_thread(_folder_missing, folder):
        return None, base, REASON_FOLDER_MISSING
    if not base:
        return folder, None, REASON_NO_BASELINE
    if not await asyncio.to_thread(git_changes.is_work_tree, folder):
        return folder, base, REASON_NOT_A_REPOSITORY
    return folder, base, None


def _short(base: Optional[str]) -> Optional[str]:
    return base[:BASE_COMMIT_SHORT_LENGTH] if base else None


async def session_changes(portal_id: str) -> dict[str, Any]:
    """The files a portal session changed since it started (see `git_changes.changed_files`), as
    `{available, reason, base_commit_short, files, truncated}`. 404 for an unknown id; every other
    failure is `available: false` with a reason. An ended session whose folder exists still answers.
    The log line holds the session id, counts and duration, never a path."""
    started = time.monotonic()
    folder, base, reason = await _changes_target(portal_id)
    listing = None
    if reason is None:
        listing = await asyncio.to_thread(git_changes.changed_files, folder, base)
        reason = REASON_GIT_FAILED if listing is None else None
    files = [asdict(f) for f in listing.files] if listing is not None else []
    log_event(
        logger, logging.INFO, "terminal.changes", "A session's changed files were read",
        session=portal_id, available=reason is None, reason=reason, count=len(files),
        duration_ms=round((time.monotonic() - started) * 1000),
    )
    return {"available": reason is None, "reason": reason, "base_commit_short": _short(base), "files": files,
            "truncated": listing.truncated if listing is not None else False}


async def session_file_diff(portal_id: str, path: str) -> dict[str, Any]:
    """The diff of one file in a session's changed list, as `{available, reason, path, binary, hunks, truncated}`.
    404 for an unknown id or a path that is not in the list. The path is only compared with the list git gave;
    it is never joined to the folder here. The log line holds the session id, counts and duration, never the path."""
    started = time.monotonic()
    folder, base, reason = await _changes_target(portal_id)
    result = None
    if reason is None:
        result = await asyncio.to_thread(git_changes.file_diff, folder, base, path)
        if result.outcome is git_changes.DiffOutcome.NOT_LISTED:
            raise NotFound("that file is not in the session's changes")
        if result.outcome is git_changes.DiffOutcome.FAILED:
            reason = REASON_GIT_FAILED
    hunks = [[asdict(line) for line in hunk] for hunk in result.hunks] if reason is None and result else []
    log_event(
        logger, logging.INFO, "terminal.file_diff", "A session's file diff was read",
        session=portal_id, available=reason is None, reason=reason,
        lines=sum(len(hunk) for hunk in hunks), duration_ms=round((time.monotonic() - started) * 1000),
    )
    return {"available": reason is None, "reason": reason, "path": path,
            "binary": bool(result and reason is None and result.binary), "hunks": hunks,
            "truncated": bool(result and reason is None and result.truncated)}


async def issue_ticket(session_id: str, caller: str) -> tuple[str, float]:
    sessions = await list_sessions()
    if not any(s.get("id") == session_id for s in sessions):
        raise NotFound("no such terminal session")
    return deps.terminal_tickets.issue(session_id, caller)


async def sessions_if_host_running() -> list[dict[str, Any]]:
    """The portal sessions, for the live list. Never starts the host and never fails: a host that can't
    be reached just means no terminal buttons."""
    try:
        return await deps.terminal_host.list_sessions_if_running()
    except TerminalHostError as err:
        log_event(
            logger, logging.WARNING, "terminal.live_lookup_failed", "The terminal host could not be reached",
            result="host_unreachable", error_type=type(err).__name__,
        )
        return []


async def link_terminals(
    live_items: list[dict[str, Any]], portal_sessions: list[dict[str, Any]]
) -> dict[str, str]:
    """Live session id -> portal session id, for each Live item a running portal session runs: the one
    place that decides it, by Claude session id. Used by the Live list and the terminals list."""
    portal_by_claude_id = {
        s["claude_session_id"]: s["id"]
        for s in portal_sessions
        if s.get("status") == STATUS_RUNNING and s.get("claude_session_id")
    }
    links = {
        item["session_id"]: portal_by_claude_id[item["session_id"]]
        for item in live_items
        if item["session_id"] in portal_by_claude_id
    }
    for live_id, terminal_id in links.items():
        # So the session memory never lists the session as a terminal one once it has ended.
        deps.session_memory.note_terminal(live_id, terminal_id)
    return links


def origin_matches_host(origin: Optional[str], host: Optional[str]) -> bool:
    """A browser WebSocket always sends `Origin`; the page that opened it must be served from `Host`."""
    if not origin or not host:
        return False
    return urlsplit(origin).netloc.lower() == host.lower()


def redeem_ticket(ticket: Optional[str], session_id: str, connection_is_local: bool) -> Optional[str]:
    """Who the WebSocket may act as (`local` or a device id), or None to refuse it.

    The ticket is used up even when another check then refuses. A `local` ticket also needs the
    connection itself to be local, and a device ticket needs Remote mode ready."""
    if not ticket:
        return None
    bound_to = deps.terminal_tickets.redeem(ticket, session_id)
    if bound_to is None:
        return None
    if bound_to == LOCAL_BOUND:
        return bound_to if connection_is_local else None
    return bound_to if deps.decisions.remote_mode_enabled() else None


async def attach(session_id: str) -> ClientConnection:
    with _host_errors():
        return await deps.terminal_host.attach(session_id)


PC_ONLY_MODE_MESSAGE = "Only the PC running the Ledger can switch a session to Auto-approve."


def refused_frame(frame: str | bytes, connection_is_local: bool) -> Optional[str]:
    """Why a viewer's frame may not reach the host, or None to pass it on.

    Only a viewer on the PC may switch a session to a mode that skips every question. Every other frame,
    malformed ones too, goes through: the host checks the schema itself.
    """
    if connection_is_local:
        return None
    try:
        data = json.loads(frame)
    except (ValueError, UnicodeDecodeError):
        return None
    if isinstance(data, dict) and data.get("type") == "set_mode" and data.get("mode") in PC_ONLY_PERMISSION_MODES:
        return PC_ONLY_MODE_MESSAGE
    return None


def register_connection(session_id: str, caller: str, close: Callable[[str], None]) -> Connection:
    device_id = None if caller == LOCAL_BOUND else caller
    return deps.terminal_connections.register(session_id, device_id, close)


def unregister_connection(connection: Connection) -> None:
    deps.terminal_connections.unregister(connection)


def _close_device_connections(device_id: str) -> None:
    deps.terminal_connections.close_device(device_id)


def _open_sessions(device_id: str) -> list[str]:
    return deps.terminal_connections.open_sessions(device_id)


def _clear_device_auto_approve(device_id: str) -> None:
    deps.decisions.clear_auto_approve_by(device_id)


def connect_device_events() -> None:
    """Wire the device list and revokes to the connection registry and to the auto-approve a device
    set. Safe to call twice."""
    device_service.on_revoke(_close_device_connections)
    device_service.on_revoke(_clear_device_auto_approve)
    device_service.set_open_sessions_provider(_open_sessions)

