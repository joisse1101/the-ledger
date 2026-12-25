"""The existing issues the user links to a follow-up: reading pasted text, adding, removing and putting back, which
repo a plain number means, and checking the linked issues on their servers.

Only `check` asks GitHub or GitLab, and only the route the user calls runs it. Everything else runs no command but
`git remote get-url`, and does not check that an issue exists. No event is written and the follow-up's status stays,
because a link says nothing about where the work went. Everything that writes is for this PC only: the routes check
locality."""

from __future__ import annotations

import contextvars
import logging
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterable, Iterator, Optional

from app.core.linked_issue import IssueRef, ProjectRepo, already_added, parse, repo_from_web_url
from app.core.log_context import log_event
from app.core.remote_url import web_url
from app.infra.issue_cli import TOOLS, UNREACHABLE, IssueCli, IssueFailure, IssueResult
from app.infra.repo_cli import RepoCli
from app.repositories import linked_issue_store as store
from app.services import follow_up_service, repo_target_service
from app.services.errors import Conflict, InvalidInput, NotFound

logger = logging.getLogger(__name__)

cli = RepoCli()
issue_cli = IssueCli()

# The most issues asked for at once.
CHECK_THREADS = 4

NOT_A_LINK = "An issue link is not valid."
LINKED_AGAIN = "This issue was linked again, so it cannot be put back."
NOT_REMOVED = "This issue was not removed."
NOTHING_LINKED = "This follow-up has no linked issue to check."
CHECK_RUNNING = "The issues of this follow-up are being checked already."

_checking_lock = threading.Lock()
_checking: set[int] = set()


def _page_of(remote: str) -> Optional[str]:
    try:
        return web_url(remote)
    except ValueError:  # `urlparse` refuses a bad IPv6 host
        return None


def repo_of_project(name: str) -> Optional[ProjectRepo]:
    """The repo a number means in the project `name`: the one repo its known projects have as `origin`, when it
    is on GitHub or GitLab. None without such a project, or when projects of that name have different repos."""
    if not name:
        return None
    pages: dict[str, str] = {}
    for target in repo_target_service.list_targets():
        if target.kind != "project" or target.label != name:
            continue
        remote = cli.remote_url(target.path)
        page = _page_of(remote) if remote else None
        if page:
            pages.setdefault(page.lower(), page)
    return repo_from_web_url(next(iter(pages.values()))) if len(pages) == 1 else None


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def refs_of_links(links: Iterable[str]) -> tuple[IssueRef, ...]:
    """The issues of full links a page sends back. They are parsed again, because the client is not trusted with
    what is linked: InvalidInput when one is not a single issue link."""
    refs = []
    for link in links:
        parsed = parse(link, None, ())
        if parsed.left or len(parsed.issues) != 1:
            raise InvalidInput(NOT_A_LINK)
        refs.append(parsed.issues[0])
    return tuple(refs)


def refs_for_flag(links: Iterable[str]) -> tuple[IssueRef, ...]:
    """The issues to save with a new flag, in the order given. InvalidInput when a link is not valid or an issue
    is given twice, so that the whole flag is refused before anything is saved."""
    refs = refs_of_links(links)
    seen = set()
    for ref in refs:
        if ref.key in seen:
            raise InvalidInput(already_added(ref))
        seen.add(ref.key)
    return refs


def _view(ref: IssueRef) -> dict[str, Any]:
    return {
        "provider": ref.provider, "host": ref.host, "repo": ref.repo_path, "number": ref.number, "url": ref.url,
        "label": ref.label,
    }


def project_repo(project: str) -> Optional[dict[str, str]]:
    """`{provider, label}` of the repo a number means in `project`, for the hint under the field."""
    repo = repo_of_project(project)
    return None if repo is None else {"provider": repo.provider, "label": repo.label}


def read(text: str, project: str, linked: list[str]) -> dict[str, Any]:
    """Read pasted text where there is no follow-up yet, and save nothing. `linked` are the links read already.
    Returns `{"issues", "left", "error"}`."""
    parsed = parse(text, repo_of_project(project), refs_of_links(linked))
    return {"issues": [_view(ref) for ref in parsed.issues], "left": list(parsed.left), "error": parsed.error}


def _ref_of(row: dict[str, Any]) -> IssueRef:
    return IssueRef(row["provider"], row["host"], row["repo_path"], row["issue_number"])


def _linked(follow_up_id: int) -> list[IssueRef]:
    return [_ref_of(row) for row in store.list_by_follow_ups([follow_up_id]).get(follow_up_id, [])]


def add(follow_up_id: int, text: str) -> dict[str, Any]:
    """Link every valid entry of `text` to a follow-up of any kind and status. Returns `{"follow_up", "added",
    "left", "error"}`, where `added` holds the new ids and `left` the refused entries as typed."""
    project = follow_up_service.require(follow_up_id)["project"]
    parsed = parse(text, repo_of_project(project), _linked(follow_up_id))
    added: list[int] = []
    left, error = list(parsed.left), parsed.error
    for entry, ref in zip(parsed.entries, parsed.issues):
        try:
            added.append(store.add(follow_up_id, ref, _stamp())["id"])
        except sqlite3.IntegrityError:  # another request linked it since the list was read
            left.append(entry)
            error = error or already_added(ref)
    log_event(logger, logging.INFO, "follow_up.issues_linked", "Issues were linked to a follow-up",
              follow_up=follow_up_id, added=len(added), refused=len(left))
    return {"follow_up": follow_up_service.get_follow_up(follow_up_id), "added": added, "left": left, "error": error}


def _require_issue(follow_up_id: int, issue_id: int) -> None:
    follow_up_service.require(follow_up_id)
    if store.find(follow_up_id, issue_id) is None:
        raise NotFound(f"Unknown linked issue {issue_id}")


def remove(follow_up_id: int, issue_id: int) -> dict[str, Any]:
    """Take a linked issue off a follow-up; nothing changes on its server. Returns `{"follow_up"}`."""
    _require_issue(follow_up_id, issue_id)
    if not store.remove(follow_up_id, issue_id, _stamp()):
        raise NotFound(f"Unknown linked issue {issue_id}")
    log_event(logger, logging.INFO, "follow_up.issue_removed", "A linked issue was removed", follow_up=follow_up_id)
    return {"follow_up": follow_up_service.get_follow_up(follow_up_id)}


def restore(follow_up_id: int, issue_id: int) -> dict[str, Any]:
    """Undo a removal. Conflict when the same issue was linked again, or nothing is removed. Returns
    `{"follow_up"}`."""
    _require_issue(follow_up_id, issue_id)
    try:
        restored = store.restore(follow_up_id, issue_id, _stamp())
    except sqlite3.IntegrityError as err:
        raise Conflict(LINKED_AGAIN) from err
    if not restored:
        raise Conflict(NOT_REMOVED)
    log_event(logger, logging.INFO, "follow_up.issue_restored", "A removed issue was put back",
              follow_up=follow_up_id)
    return {"follow_up": follow_up_service.get_follow_up(follow_up_id)}


@contextmanager
def _only_check_of(follow_up_id: int) -> Iterator[None]:
    """Conflict while another check of the same follow-up runs."""
    with _checking_lock:
        if follow_up_id in _checking:
            raise Conflict(CHECK_RUNNING)
        _checking.add(follow_up_id)
    try:
        yield
    finally:
        with _checking_lock:
            _checking.discard(follow_up_id)


def _read_all(refs: list[IssueRef]) -> list[IssueResult]:
    session = issue_cli.session()
    with ThreadPoolExecutor(max_workers=CHECK_THREADS) as pool:
        # A thread starts with an empty context, so each call takes a copy that holds the request ID for the log.
        running = [pool.submit(contextvars.copy_context().run, session.read, ref) for ref in refs]
        return [future.result() for future in running]


def _saved(issue_id: int, result: IssueResult) -> store.CheckResult:
    if isinstance(result, IssueFailure):
        return store.CheckResult(issue_id, error=result.kind)
    return store.CheckResult(issue_id, status=result.state, title=result.title)


def check(follow_up_id: int) -> dict[str, Any]:
    """Ask the servers for every linked issue of one follow-up and save what they say. Returns `{"follow_up",
    "reached"}`; `reached` is false, and nothing is saved, when no issue's server could be reached. InvalidInput
    when nothing is linked, Conflict while a check of this follow-up runs."""
    follow_up_service.require(follow_up_id)
    with _only_check_of(follow_up_id):
        rows = store.list_by_follow_ups([follow_up_id]).get(follow_up_id, [])
        if not rows:
            raise InvalidInput(NOTHING_LINKED)
        results = _read_all([_ref_of(row) for row in rows])
        failures = [
            (TOOLS[row["provider"]], result.kind)
            for row, result in zip(rows, results) if isinstance(result, IssueFailure)
        ]
        reached = len(failures) < len(rows) or any(kind != UNREACHABLE for _, kind in failures)
        if reached:
            store.save_results([_saved(row["id"], result) for row, result in zip(rows, results)], _stamp())
    for tool, kind in sorted(set(failures)):
        log_event(logger, logging.WARNING, "follow_up.issue_check_failed", "Linked issues could not be checked",
                  follow_up=follow_up_id, tool=tool, kind=kind)
    log_event(logger, logging.INFO, "follow_up.issues_checked", "The linked issues of a follow-up were checked",
              follow_up=follow_up_id, issues=len(rows), failed=len(failures), saved=reached)
    return {"follow_up": follow_up_service.get_follow_up(follow_up_id), "reached": reached}
