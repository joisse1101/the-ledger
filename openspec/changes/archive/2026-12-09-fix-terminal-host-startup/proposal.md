# Proposal

## Why

On an installed copy (the stable copy made from a release zip), every `POST /api/terminals` returns 503 and no terminal can ever start. The terminal session host crashes on `import httpx` in `api/app/terminal_host/permissions.py`. `httpx` is listed only in `api/requirements-dev.txt`, and a release package ships and installs only `api/requirements.txt`, so a dev checkout and the test suite pass while a release install breaks. The backend starts the host with its output discarded, so the crash is invisible: the only symptom is "the terminal host did not start in time".

## What Changes

- Add `httpx`, `starlette` and `pydantic` to `api/requirements.txt`, the runtime requirements a release install uses. `httpx` is the missing package that crashes the host; the backend also imports `starlette` and `pydantic` directly, and today they arrive only as dependencies of `fastapi` (a source scan of `main` found no other gaps).
- Add a test that fails when a third-party package imported by the session host at startup is missing from `api/requirements.txt`, so the same class of mistake cannot ship again.
- Write the session host's stdout and stderr to `terminal-host.log` in the ledger folder, replacing the discard, so a startup crash leaves its traceback on disk.
- Name that log in the host-unavailable error and write the host's last output to the backend's own log when the host does not start in time.
- Document the log and the fix in the wiki, with where to look when terminals return 503.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release-package`: adds a requirement that the requirements file a release install uses lists every third-party package the app imports to run, including the session host.
- `browser-terminal`: adds a requirement that a session host that fails to start leaves a record of why, in a log file the user can find.

## Impact

- Code: `api/requirements.txt`, `api/app/infra/terminal_host_client.py` (how the host is spawned and the 503 message), a new test under `api/tests/`.
- Docs: `wiki/contributing/Setup-And-Run.md` (the session host section) and `wiki/contributing/backend/API-Routes.md` (the 503 description).
- No API shape changes. The 503 stays a 503; only its message and the on-disk record change.
- Existing installs of 1.1.0 stay broken until they get a build with the fix or `httpx` installed by hand. A new release is needed to reach them.
- Branch: this worktree's branch lacks the agent SDK change (#131) that introduced the import, so it is rebased onto `main` before any code changes.
