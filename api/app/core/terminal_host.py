"""Names and limits the terminal session host and the backend's host client agree on."""

from pathlib import Path

from app.core import data_dir


def default_ledger_dir() -> Path:
    """The folder for terminal-host.json and the terminals folder: `.ledger/` in the data folder."""
    return data_dir.ledger_dir()


HOST_FILE_NAME = "terminal-host.json"
TERMINALS_DIR_NAME = "terminals"
SECRET_HEADER = "x-ledger-host-secret"
LOOPBACK = "127.0.0.1"

CONTROL_PATH = "/control"
ATTACH_PATH_PREFIX = "/sessions/"
ATTACH_PATH_SUFFIX = "/attach"

# Bumped when the host learns a new control message field. Start modes other than `new` need 2: an older
# host ignores `mode` and would silently start a plain new session.
HOST_PROTOCOL = 2
MODE_PROTOCOL = 2

MODE_NEW = "new"
MODE_CONTINUE = "continue"
MODE_RESUME = "resume"
START_MODES = (MODE_NEW, MODE_CONTINUE, MODE_RESUME)

MAX_RUNNING_SESSIONS = 4
REPLAY_BUFFER_BYTES = 256 * 1024
EXITED_RETENTION_SECONDS = 600.0
IDLE_EXIT_SECONDS = 600.0
# Ending a session asks Claude to exit, then waits this long before killing its process tree.
EXIT_GRACE_SECONDS = 10.0
# Between the keys that ask Claude to exit, so it handles each before the next arrives.
EXIT_KEY_PAUSE_SECONDS = 0.3
DEFAULT_COLS = 80
DEFAULT_ROWS = 24

ERROR_LIMIT = "limit"
ERROR_NOT_FOUND = "not_found"
ERROR_SPAWN_FAILED = "spawn_failed"
ERROR_BAD_REQUEST = "bad_request"
