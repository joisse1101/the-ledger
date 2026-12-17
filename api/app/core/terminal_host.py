"""Names and limits the terminal session host and the backend's host client agree on."""

from pathlib import Path
from typing import Optional

from app.core import data_dir


def default_ledger_dir() -> Path:
    """The folder for terminal-host.json and the terminals folder: `.ledger/` in the data folder."""
    return data_dir.ledger_dir()


def default_registry_dir() -> Path:
    """Claude Code's folder of live-session files (`<pid>.json`), which the host tidies after a death."""
    return Path.home() / ".claude" / "sessions"


HOST_FILE_NAME = "terminal-host.json"
# The host's stdout and stderr, so a crash while starting is readable. Rotated to `.1` at start past the limit.
HOST_LOG_NAME = "terminal-host.log"
HOST_LOG_ROTATED_NAME = HOST_LOG_NAME + ".1"
HOST_LOG_MAX_BYTES = 1024 * 1024
HOST_LOG_TAIL_BYTES = 4096
TERMINALS_DIR_NAME = "terminals"
SECRET_HEADER = "x-ledger-host-secret"
LOOPBACK = "127.0.0.1"

CONTROL_PATH = "/control"
ATTACH_PATH_PREFIX = "/sessions/"
ATTACH_PATH_SUFFIX = "/attach"

# Bumped when the host learns a new control message field. 2 is the Agent SDK host: an older host runs
# its sessions in a pseudo-terminal, so the backend replaces it when idle and refuses to start beside it
# when busy.
HOST_PROTOCOL = 2

# A control message may carry the backend request's ID under this key, so the host's lines for that call
# share its `trace_id`. It is optional and additive: an old host ignores it and an old backend sends none,
# so HOST_PROTOCOL did not change.
TRACE_ID_FIELD = "trace_id"

# The start request may carry the folder's HEAD commit, the baseline of the Changes tab, as `base_commit`.
# Also optional and additive, so HOST_PROTOCOL did not change. It later goes to git as an argument, so only
# a full hex object name (SHA-1 or SHA-256) is accepted.
BASE_COMMIT_FIELD = "base_commit"
_COMMIT_HASH_LENGTHS = (40, 64)
_HEX_DIGITS = frozenset("0123456789abcdef")


def checked_base_commit(value: object) -> Optional[str]:
    """`value` when it is a full lowercase hex commit hash, else None (anything else is ignored, never passed on)."""
    if isinstance(value, str) and len(value) in _COMMIT_HASH_LENGTHS and set(value) <= _HEX_DIGITS:
        return value
    return None


# What the backend sends the host. The browser's "continue" is resolved to a session id first
# (see `domain.start_targets.MODE_CONTINUE`).
MODE_NEW = "new"
MODE_RESUME = "resume"
START_MODES = (MODE_NEW, MODE_RESUME)

# The default only: the backend sends the user's `max_running` setting in every start request.
MAX_RUNNING_SESSIONS = 4
MIN_MAX_RUNNING = 1
MAX_MAX_RUNNING = 10
EXITED_RETENTION_SECONDS = 600.0
IDLE_EXIT_SECONDS = 600.0
# Ending a session interrupts and disconnects its client, then waits this long per step before
# stopping the process tree.
EXIT_GRACE_SECONDS = 5.0
# Background tasks listed per session. A design choice, not an SDK limit: a 21st task replaces the oldest
# done (else failed) one, and is counted as left out when all 20 are still active.
MAX_BACKGROUND_TASKS = 20
# Tool names that start a sub-agent, and how many of their calls the host remembers to name tasks.
SUBAGENT_TOOL_NAMES = frozenset({"Agent", "Task"})
MAX_REMEMBERED_AGENT_CALLS = 100
# Progress lines kept per task, for a task view whose output file is missing or empty.
TASK_PROGRESS_MAX_LINES = 200
# The newest part of a task's output file that is read and returned.
TASK_OUTPUT_MAX_BYTES = 200 * 1024
# A `send` message is refused above this many UTF-8 bytes.
MAX_MESSAGE_BYTES = 100 * 1024
# Permission modes a viewer may pick. Bypass skips every question, so only a viewer on this PC may
# switch to it; a paired device gets the other three.
PERMISSION_MODES = ("default", "acceptEdits", "plan", "bypassPermissions")
PC_ONLY_PERMISSION_MODES = frozenset({"bypassPermissions"})
# Lets a session switch into bypass later without starting in it.
ALLOW_BYPASS_FLAG = "allow-dangerously-skip-permissions"
# The terminal size no longer matters (the view is not a terminal); the start request still carries it.
DEFAULT_COLS = 80
DEFAULT_ROWS = 24

ERROR_LIMIT = "limit"
ERROR_NOT_FOUND = "not_found"
ERROR_SPAWN_FAILED = "spawn_failed"
ERROR_BAD_REQUEST = "bad_request"
