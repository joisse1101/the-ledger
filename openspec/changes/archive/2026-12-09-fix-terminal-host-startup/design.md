# Design

## Context

The terminal session host is a separate process that the backend starts with `python -m app.terminal_host`, using its own interpreter. See proposal.md for why it fails on a release install. Everything below describes `main` (commit `1049c6f` and later, with #131); this worktree's branch is behind it and does not have `terminal_host/permissions.py`.

Observed: the host's imports are `httpx` and `claude_agent_sdk` (third-party), plus `websockets` through the server, and `app.*` modules. `requirements.txt` lists `claude-agent-sdk` and `websockets` but not `httpx`; `requirements-dev.txt` lists `-r requirements.txt` plus `pytest` and `httpx`. A release zip ships only `requirements.txt` (see `scripts/Ledger-Common.ps1`, which picks `requirements-dev.txt` only when the file exists).

Observed: `TerminalHostClient._start_host` passes `subprocess.DEVNULL` for stdin, stdout and stderr, and the host calls `logging.basicConfig(level=logging.INFO)`, so its log lines go to stderr and are lost too. The backend logs through the `ledger` logger to its own console only; no file is written for either process.

Observed: a read-only scan of the source on `main` (both entry points, no installs) found three third-party packages imported but not listed in `requirements.txt`: `httpx` (host only, the crash), and `starlette` and `pydantic` (backend only, many files each). Everything else the code imports is listed.

Assumed, unchecked: that `starlette` and `pydantic` arrive today as dependencies of `fastapi`, which is why the backend runs. The scan installed nothing, so it could not confirm this, nor whether `mcp` or `claude-agent-sdk` pull in `httpx`. The scan also did not cover `cli.py`.

## Goals / Non-Goals

**Goals:**

- A release install starts a terminal.
- A missing runtime package is caught by the test suite, not by a user.
- A host crash while starting is readable afterwards.

**Non-Goals:**

- Failing fast when the host process has already exited. The start still waits up to 15 seconds before reporting; the log makes the cause visible, which is what was missing.
- A general log file for the backend, or log viewing in the web page.
- Pinning versions in `requirements.txt`; the file is unpinned on purpose apart from `mcp` and `claude-agent-sdk`.
- Cutting a release. Installs of 1.1.0 stay broken until the owner publishes a build that contains this fix.

## Decisions

### Add `httpx`, `starlette` and `pydantic` to `requirements.txt`, unpinned

The host uses `httpx` directly (`permissions.py`), so it is a runtime dependency and belongs in the runtime file. It stays in `requirements-dev.txt` only through the `-r requirements.txt` line, so the dev file needs no change. The backend imports `starlette` and `pydantic` directly, so they are listed too: the app should not depend on `fastapi` happening to install them, and the guard test below requires a direct entry. All three are left unpinned to match the other entries, since the project does not pin versions apart from `mcp` and `claude-agent-sdk`.

### Check the requirements with a test that reads the code's imports

A new test reads the source of the modules the host and the backend load at startup and compares their third-party imports with `requirements.txt`. It starts at `app.terminal_host.__main__` and `app.main` and follows `app.*` imports through the source files, without importing or running anything. A "third-party import" is any top-level module name that is not in `sys.stdlib_module_names`, not `app`, and not under an `if TYPE_CHECKING:` block, since that never runs.

The import name is mapped to its distribution name with `importlib.metadata.packages_distributions()`, which handles names that differ (`claude_agent_sdk` is `claude-agent-sdk`) without a hand-kept table. Both names are compared after lowercasing and treating `_` and `-` as the same. The test requires a direct entry in `requirements.txt` and does not accept a package that arrives only as another package's dependency, because that is how `httpx` could vanish silently.

Alternatives considered:

- Start the host in a clean virtual environment built from `requirements.txt` only. It tests the real thing, but it needs a network install and many seconds, so it does not belong in the normal suite.
- Move `httpx` and stop. It fixes this bug and leaves the next one possible, which is why the test is in scope.

The backend entry is included because the same mistake is possible there and the spec covers "the backend and the host"; it is also what names `starlette` and `pydantic`. The test runs a second time as an independent check of the scan: if it reports a package beyond those three, the fix is a line in `requirements.txt`, made in this change.

### Write the host's output to `terminal-host.log` in the ledger folder

`_start_host` opens `<ledger folder>/terminal-host.log` for appending and passes it as stdout, with stderr redirected into stdout, then closes its own handle once the process has started. The file name is a constant beside `HOST_FILE_NAME` in `app/core/terminal_host.py`. The redirect, rather than a file handler inside the host, is what catches a crash during import, because that happens before the host configures any logging.

The client writes one separator line with the start time before each spawn, so runs can be told apart when reading the tail. The folder is created first if it does not exist yet, because the host has not made it on the first ever start.

Alternatives considered:

- A `RotatingFileHandler` inside the host. It bounds size well, but it would miss import crashes, so it is not enough alone.
- A log next to the backend's output or in the system temp folder. The data folder is where the other host files live, is gitignored, and is what a user is told to look in.

### Keep the log bounded by rotating at start

Before opening the log, if it is larger than 1 MiB, it is renamed to `terminal-host.log.1`, replacing any older copy. This keeps at most about two files of recent output, so the log cannot grow without limit across many starts. A single long-lived host writes only its INFO lines, and the host ends ten minutes after its last session, so growth inside one run is small.

### Point the 503 at the log and copy the tail to the backend log

When the wait for the host times out, the error message names `terminal-host.log` and the `.ledger` folder, not an absolute path, because the message reaches the browser and a paired device and should not reveal the user's folder layout. The client also logs the last part of the file (up to 4 KiB) at error level through the `ledger` logger, which is where a developer already looks. The structured fields are the log file name and the tail.

### Rebase before changing code

This worktree is clean and its branch is an ancestor of `origin/main`, so bringing it up to date is a fast-forward that cannot conflict. It runs first, because the files being changed (`terminal_host_client.py`, `permissions.py`) differ between the two.

## Risks / Trade-offs

[The import test over-reports, for example for an import in a rarely used branch] → Imports inside functions are counted on purpose, because they still need the package at runtime; only `TYPE_CHECKING` blocks are skipped.

[The import test misses a dynamic import] → Accepted. The test targets plain `import` statements, which is how this bug happened.

[The test reports packages beyond the three the scan found] → Each is a one-line addition, and catching them is the point; the tasks run the test before the requirements are edited so the full list is known up front.

[The log holds paths or session ids from the host's output] → It stays in the gitignored data folder on the user's own machine, like the other host files; nothing in it is sent anywhere. Tokens and secrets are not logged by the host today, and the new code logs only the tail of this file.

[Handle inheritance: a file handle passed to a detached child on Windows] → Python supports redirected standard handles with `close_fds=True` since 3.7. A test with a fake spawn checks the handle and arguments, and the manual check below confirms the real behaviour.

## Migration Plan

For users already on 1.1.0, the fix reaches them only with a new release; until then the workaround is to install `httpx` into that copy's Python environment by hand. A newer install refreshes its environment when the requirements file changes (the install stamps the requirements), so no extra step is needed after upgrading.

Rollback is reverting the change. The log file is left behind harmlessly in the gitignored data folder.
