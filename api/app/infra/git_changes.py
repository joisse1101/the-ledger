"""Reads what changed in a session's folder with git. Every call is an argument list with a short timeout,
never a shell string, and goes through `_git`, which switches off what a repository can use to run code
or change the output: the folder is a repository the server reads for a remote device, so its config and
attributes are untrusted. Any failure gives `None`, never an error."""

from __future__ import annotations

import logging
import os
import subprocess
from pathlib import Path
from typing import Callable, Optional

from app.core.log_context import log_event
from app.core.terminal_host import checked_base_commit
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

GIT_CHANGES_TIMEOUT_SECONDS = 5

# git's empty tree: reading attributes from it ignores the repository's `.gitattributes` (custom diff drivers).
EMPTY_TREE = "4b825dc642cb6eb9a414a2c4b2c8d17dcb7d5c11"


def _git(
    folder: str, args: list[str], run: Callable[..., subprocess.CompletedProcess] = subprocess.run
) -> Optional[bytes]:
    """The stdout of `git <args>` run in `folder`, or `None` when git cannot run, fails or times out.

    The folder's config and attributes are not trusted: no pager, no fsmonitor, no hooks, no external diff,
    no attributes from the work tree, literal paths, no optional locks and no prompts. Output is bytes so
    the caller can decode it as UTF-8 and parse `-z` records."""
    command = [
        "git", "--no-pager", "-C", folder,
        "-c", "core.fsmonitor=false", "-c", f"core.hooksPath={os.devnull}", "-c", "diff.external=",
        f"--attr-source={EMPTY_TREE}", "--literal-pathspecs", *args,
    ]
    env = {k: v for k, v in os.environ.items() if k != "GIT_EXTERNAL_DIFF"}
    env.update({"GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0", "GIT_PAGER": "cat"})
    try:
        result = run(
            command, capture_output=True, text=False, timeout=GIT_CHANGES_TIMEOUT_SECONDS, env=env,
            creationflags=NO_WINDOW,
        )
    except subprocess.TimeoutExpired:
        # The folder's last name only: its full path holds the user's folders.
        log_event(
            logger, logging.WARNING, "git_changes.timeout", "git took too long",
            name=Path(folder).name, timeout_seconds=GIT_CHANGES_TIMEOUT_SECONDS,
        )
        return None
    except OSError as err:
        log_event(
            logger, logging.WARNING, "git_changes.git_failed", "git could not be run",
            name=Path(folder).name, error_type=type(err).__name__,
        )
        return None
    if result.returncode != 0:
        return None
    return result.stdout or b""


def rev_parse_head(
    folder: str, run: Callable[..., subprocess.CompletedProcess] = subprocess.run
) -> Optional[str]:
    """The commit HEAD names in the git work tree at `folder` (a full hex hash), or `None` when it is not a
    work tree, has no commit yet, git fails, or git takes longer than `GIT_CHANGES_TIMEOUT_SECONDS`."""
    output = _git(folder, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], run)
    if output is None:
        return None
    return checked_base_commit(output.decode("utf-8", errors="replace").strip())
