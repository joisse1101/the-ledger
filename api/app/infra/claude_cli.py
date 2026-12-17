"""Runs Claude Code headless (`claude -p`) for one short answer. The only place that starts `claude`.

The command, the working folder and the environment are fixed here so a run never shows a window, never
loads slash commands, MCP servers or tools, and is recognisable as the Ledger's own (see `core/headless`).
`run` and `which` are injected, so tests use fakes and never start the real program.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
from typing import Callable, Optional

from app.core import headless
from app.core.log_context import log_event
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 120
REASON_LIMIT = 200


class ClaudeRunFailed(Exception):
    """The run gave no answer; the message is a short reason that is safe to show and store."""


def command(model: str, executable: str = "claude") -> list[str]:
    """The argument list: print mode, the model, no slash commands, only the Ledger's own (no) MCP config,
    no tools. Never `--bare`: it ignores the user's login."""
    return [
        executable, "-p", "--model", model, "--disable-slash-commands", "--strict-mcp-config",
        "--allowedTools", "", "--tools", "",
    ]


def _short(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= REASON_LIMIT else flat[: REASON_LIMIT - 3] + "..."


class ClaudeCli:
    def __init__(
        self,
        run: Callable[..., subprocess.CompletedProcess] = subprocess.run,
        which: Callable[[str], Optional[str]] = shutil.which,
    ) -> None:
        self._run = run
        self._which = which

    def ask(self, prompt: str, model: str = "haiku") -> str:
        """Claude's answer to `prompt`, or ClaudeRunFailed. The prompt goes in on standard input."""
        executable = self._which("claude")
        if executable is None:
            raise ClaudeRunFailed("Claude Code was not found. Install it and sign in, then Retry.")
        folder = headless.headless_dir()
        folder.mkdir(parents=True, exist_ok=True)
        env = {**os.environ, headless.HEADLESS_ENV: "1"}
        try:
            result = self._run(
                command(model, executable), input=prompt, capture_output=True, text=True, encoding="utf-8",
                cwd=str(folder), env=env, timeout=TIMEOUT_SECONDS, creationflags=NO_WINDOW,
            )
        except subprocess.TimeoutExpired as err:
            self._log("timeout")
            raise ClaudeRunFailed("Claude did not answer in time. Retry later.") from err
        except OSError as err:
            self._log("os_error")
            raise ClaudeRunFailed("Claude Code could not be started.") from err
        if result.returncode != 0:
            self._log("exit_code", code=result.returncode)
            detail = _short(result.stderr or "")
            raise ClaudeRunFailed(
                "Claude could not be reached. Sign in to Claude Code, then Retry."
                + (f" ({detail})" if detail else "")
            )
        answer = (result.stdout or "").strip()
        if not answer:
            self._log("empty")
            raise ClaudeRunFailed("Claude returned no summary. Retry later.")
        return answer

    @staticmethod
    def _log(result: str, **attributes: object) -> None:
        # The kind of failure only; never the prompt, the answer or stderr.
        log_event(logger, logging.WARNING, "claude_cli.failed", "A headless Claude run failed", result=result, **attributes)
