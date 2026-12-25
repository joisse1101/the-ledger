"""Reads the status and title of one linked issue by running `gh` (GitHub) or `glab` (GitLab). Every call goes
through the injected `run`, so tests use a fake.

The server, repo and number are separate arguments, never a shell string. `gh` is only ever given github.com. A
GitLab server gets an issue request only after `glab auth status` for that server succeeded, and `glab` runs without
the variables that carry a token or point elsewhere, so only the sign-in stored for that server is used. A tool's
error text is read to name the failure and is then dropped: log records hold the tool and the kind only."""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import threading
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Optional, Union
from urllib.parse import quote

from app.core.linked_issue import IssueRef
from app.core.log_context import log_event
from app.core.remote_url import GITHUB_HOST
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 20
TITLE_MAX = 300
TOOLS = {"github": "gh", "gitlab": "glab"}

NOT_FOUND = "not-found"
NO_CLI = "no-cli"
UNREACHABLE = "unreachable"
FAILED = "failed"

# The root of the drive: it always exists and has no folder above it, so no repo's settings are picked up.
NEUTRAL_FOLDER = Path(os.path.abspath(os.sep))

# Prompts, colour, telemetry and update notices off.
_QUIET = {
    "GH_PROMPT_DISABLED": "1",
    "GH_NO_UPDATE_NOTIFIER": "1",
    "NO_PROMPT": "1",
    "GLAB_CHECK_UPDATE": "false",
    "GLAB_SEND_TELEMETRY": "false",
    "NO_COLOR": "1",
}
_DROPPED = {
    "gh": ("GH_HOST", "GH_REPO"),
    "glab": (
        "GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN", "CI_JOB_TOKEN", "GITLAB_HOST", "GITLAB_URI",
        "GL_HOST", "GITLAB_API_HOST", "GITLAB_REPO", "GITLAB_SUBFOLDER",
    ),
}

_GH_SIGN_IN_EXIT = 4
_HTTP_CODE = re.compile(r"HTTP (\d{3})\b")
_NO_SIGN_IN = ("authenticated with glab", "401 unauthorized")
_NO_CONNECTION = (
    "error connecting to", "dial tcp", "no such host", "connection refused", "network is unreachable", "i/o timeout",
    "context deadline exceeded", "tls handshake timeout", "actively refused",
)
# Characters that reorder or break the line a title is shown in.
_REORDERING = frozenset("\u061c\u200e\u200f\u2028\u2029\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069")


@dataclass(frozen=True)
class IssueRead:
    state: str  # "open", "closed" or "not-planned"
    title: str


@dataclass(frozen=True)
class IssueFailure:
    kind: str  # NOT_FOUND, NO_CLI, UNREACHABLE or FAILED


IssueResult = Union[IssueRead, IssueFailure]


def _clean_title(title: str) -> str:
    spaced = " ".join(title.split())
    # "Cc" are control characters; "Cs" are unpaired surrogates, which cannot be stored.
    kept = "".join(c for c in spaced if c not in _REORDERING and unicodedata.category(c) not in ("Cc", "Cs"))
    return " ".join(kept.split())[:TITLE_MAX].rstrip()


def _environment(tool: str) -> dict[str, str]:
    kept = {name: value for name, value in os.environ.items() if name.upper() not in _DROPPED[tool]}
    return {**kept, **_QUIET}


def _http_code(text: str) -> Optional[int]:
    found = _HTTP_CODE.search(text)
    return int(found[1]) if found else None


def _is_unconnected(text: str) -> bool:
    lowered = text.lower()
    return any(marker in lowered for marker in _NO_CONNECTION)


def _sign_in_failure(text: str) -> str:
    """Why `glab auth status` failed. Its exit code is the same for a missing sign-in and a missing network."""
    lowered = text.lower()
    if any(marker in lowered for marker in _NO_SIGN_IN) or _http_code(text) == 401:
        return NO_CLI
    return UNREACHABLE if _is_unconnected(text) else FAILED


def _request_failure(text: str) -> str:
    """Why `gh api` or `glab api` failed, from what it printed on standard error."""
    code = _http_code(text)
    if code == 401:
        return NO_CLI
    if code in (403, 404, 410):
        return NOT_FOUND
    if code is None and _is_unconnected(text):
        return UNREACHABLE
    return FAILED


def _answer(ref: IssueRef, stdout: str) -> IssueResult:
    """The issue in a server's answer. Anything unexpected is a failure, because the server is not trusted."""
    try:
        issue: Any = json.loads(stdout)
    except (ValueError, RecursionError):
        return IssueFailure(FAILED)
    if not isinstance(issue, dict):
        return IssueFailure(FAILED)
    is_github = ref.provider == "github"
    if is_github and "pull_request" in issue:
        return IssueFailure(NOT_FOUND)
    number = issue.get("number" if is_github else "iid")
    state, title = issue.get("state"), issue.get("title")
    if type(number) is not int or state not in ("open" if is_github else "opened", "closed"):
        return IssueFailure(FAILED)
    if not isinstance(title, str):
        return IssueFailure(FAILED)
    if number != ref.number:  # a moved issue answers with its new number
        return IssueFailure(NOT_FOUND)
    if state != "closed":
        return IssueRead("open", _clean_title(title))
    planned = not (is_github and issue.get("state_reason") == "not_planned")
    return IssueRead("closed" if planned else "not-planned", _clean_title(title))


class IssueCli:
    def __init__(self, run: Callable[..., subprocess.CompletedProcess] = subprocess.run) -> None:
        self._run = run

    def session(self) -> "IssueSession":
        """The reader for one check, which asks for each GitLab server's sign-in once."""
        return IssueSession(self)

    def _execute(self, command: list[str]) -> Union[subprocess.CompletedProcess, IssueFailure]:
        try:
            return self._run(
                command,
                cwd=NEUTRAL_FOLDER,
                env=_environment(command[0]),
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                timeout=TIMEOUT_SECONDS,
                creationflags=NO_WINDOW,
            )
        except FileNotFoundError:
            return IssueFailure(NO_CLI)
        except subprocess.TimeoutExpired:
            return IssueFailure(UNREACHABLE)
        except OSError:
            return IssueFailure(FAILED)

    def _sign_in(self, host: str) -> Optional[IssueFailure]:
        result = self._execute(["glab", "auth", "status", "--hostname", host])
        if isinstance(result, IssueFailure):
            return result
        if result.returncode == 0:
            return None
        return IssueFailure(_sign_in_failure(f"{result.stdout}\n{result.stderr}"))

    def _request(self, ref: IssueRef) -> IssueResult:
        if ref.provider == "github":
            command = ["gh", "api", "--hostname", GITHUB_HOST, f"repos/{ref.repo_path}/issues/{ref.number}"]
        else:
            path = f"projects/{quote(ref.repo_path, safe='')}/issues/{ref.number}"
            command = ["glab", "api", "--hostname", ref.host, path]
        result = self._execute(command)
        if isinstance(result, IssueFailure):
            return result
        if result.returncode == 0:
            return _answer(ref, result.stdout)
        if command[0] == "gh" and result.returncode == _GH_SIGN_IN_EXIT:
            return IssueFailure(NO_CLI)
        return IssueFailure(_request_failure(result.stderr))


class IssueSession:
    """Reads the issues of one check. `read` may be called from several threads at once."""

    def __init__(self, cli: IssueCli) -> None:
        self._cli = cli
        self._lock = threading.Lock()
        self._host_locks: dict[str, threading.Lock] = {}
        self._sign_ins: dict[str, Optional[IssueFailure]] = {}

    def read(self, ref: IssueRef) -> IssueResult:
        result = self._read(ref)
        if isinstance(result, IssueFailure):
            log_event(
                logger, logging.WARNING, "issue_cli.failed", "An issue could not be read",
                tool=TOOLS[ref.provider], kind=result.kind,
            )
        return result

    def _read(self, ref: IssueRef) -> IssueResult:
        if ref.provider == "github":
            # Another GitHub server is not supported, so nothing is run for it.
            return self._cli._request(ref) if ref.host == GITHUB_HOST else IssueFailure(NO_CLI)
        refused = self._signed_in(ref.host)
        return refused if refused is not None else self._cli._request(ref)

    def _signed_in(self, host: str) -> Optional[IssueFailure]:
        """None when `glab` is signed in to the server, else why its issues cannot be asked for."""
        with self._lock:
            host_lock = self._host_locks.setdefault(host, threading.Lock())
        with host_lock:
            if host not in self._sign_ins:
                self._sign_ins[host] = self._cli._sign_in(host)
            return self._sign_ins[host]
