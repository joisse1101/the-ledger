# Tasks

## 1. Setup

- [x] 1.1 Fast-forward this branch to `origin/main` (`git fetch origin`, then `git merge --ff-only origin/main`) and verify `api/app/terminal_host/permissions.py` exists and `git status` is clean apart from this change's folder.
- [x] 1.2 Create `api/.venv` in this worktree with `python -m venv .venv` and install `api/requirements-dev.txt` into it. Verify `api\.venv\Scripts\python.exe -c "import httpx, claude_agent_sdk, websockets"` exits 0.

## 2. Runtime requirements cover the host

- [x] 2.1 Add `api/tests/test_runtime_requirements.py`: it reads the source of the modules reached from `app.terminal_host.__main__` and `app.main` by following `app.*` imports, skips `TYPE_CHECKING` blocks, and fails naming any third-party package that `api/requirements.txt` does not list directly (names mapped with `importlib.metadata.packages_distributions()`, compared with `_` and `-` equal). Verify that, run before 2.2, it fails and names `httpx`, `starlette` and `pydantic` (the three a source scan of `main` found). This run is the second, independent check: if it names any other package, list it in the commit message.
- [x] 2.2 Add `httpx`, `starlette` and `pydantic` to `api/requirements.txt`, plus any other package 2.1 named. Verify the 2.1 test now passes and `api\.venv\Scripts\python.exe -m pytest tests/test_runtime_requirements.py` exits 0.
- [x] 2.3 Add one line to `wiki/contributing/Install-And-Release.md` saying a package the app imports at runtime goes in `requirements.txt`, not only the dev file, and that `test_runtime_requirements.py` checks it. Verify `python scripts/check_docs.py` from the repo root exits 0.

## 3. The host leaves a log

- [x] 3.1 Add the host log file name constant beside `HOST_FILE_NAME` in `api/app/core/terminal_host.py`, and change `TerminalHostClient._start_host` in `api/app/infra/terminal_host_client.py` to create the ledger folder, write a separator line with the start time, and pass the log (appended, stderr into stdout) as the host's stdout and stderr instead of `DEVNULL`. Verify with a test that a fake spawn receives an open file for stdout and `subprocess.STDOUT` for stderr, and that the log gains a separator line per start.
- [x] 3.2 Rotate the log at start: when it is over 1 MiB, rename it to the `.1` file, replacing any older one. Verify with a test that a 2 MiB log becomes `terminal-host.log.1` and a new small log is started, and that a log under the limit is kept.
- [x] 3.3 Make a start that times out name the log: the `TerminalHostUnavailableError` message mentions `terminal-host.log` in the `.ledger` folder without an absolute path, and the last 4 KiB of the log are written at error level through the `ledger` logger. Verify with a test using a fake spawn that never publishes a host file (short timeout), asserting the message text, that it holds no absolute path, and the logged tail.
- [x] 3.4 Cover a real crash: add a test that passes the client a `spawn` which runs `sys.executable -c "import a_module_that_does_not_exist"` with the client's own redirection, and verify the traceback is in the log file and the start raises `TerminalHostUnavailableError`.
- [x] 3.5 Make the install import skip the log files like `terminal-host.json` (`$script:ImportSkip` in `Install-Ledger.ps1`: the log and its `.1` file). Verify with a case in `api/tests/test_install_release.py` (where the import cases live) that an import leaves them behind, and that existing cases still pass.
- [x] 3.6 Document the log: in `wiki/contributing/Setup-And-Run.md` (session host section) say where `terminal-host.log` is, that it holds startup crashes, and how it is bounded; in `wiki/contributing/backend/API-Routes.md` update the 503 line to say the message points to it. Verify `python scripts/check_docs.py` exits 0.

## 4. Integration checks

- [x] 4.1 Run the full Python suite once, from `api/` with the default temp folder (not `--basetemp`): `api\.venv\Scripts\python.exe -m pytest`, and `api\.venv\Scripts\python.exe -m pytest ../scripts/tests`. Verify both exit 0.
- [x] 4.2 Start a real host against a throwaway data folder under this worktree's `.scratch/` by setting `LEDGER_DATA_DIR`, and start it through `TerminalHostClient.ensure_host()`. Verify `terminal-host.json` and `terminal-host.log` appear there, the host is reachable, and the host is stopped and `.scratch/` cleaned up afterwards.

## Workflow follow-up

- Review the change with `/jois-code:review`, then open a pull request when the owner asks.
- Publish a release that contains the fix (owner's call); until then 1.1.0 installs stay broken. The stopgap for such an install is `pip install httpx` into that copy's Python environment, outside this repo.
- Archive the change after the review, updating the `release-package` and `browser-terminal` specs from the deltas.
