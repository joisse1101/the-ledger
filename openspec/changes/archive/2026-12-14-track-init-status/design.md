# Design

## Context

The Projects page already has slow, per-project columns: Source, Issues and PRs (`project-repo-info`). They come from `GET /api/projects/repos`, which takes no parameters, fans out over the known projects in a small thread pool (`project_repo_service.ProjectRepoLookup`), runs `git` and `gh` through an injectable wrapper (`app/infra/repo_cli.py`), and caches each answer for 300 s (60 s when incomplete). `POST /api/refresh` clears that cache, and the frontend's `useProjectRepos()` is its own React Query, joined by path in `ProjectsList.tsx` and refetched by the refresh mutation.

The toolkit's check is a script at `~/.claude/skills/jois-init-docs-templates/check/check_init.py`, installed by the toolkit's installer. It is run as `python check_init.py <folder> <opsx|docs>`. It prints one JSON object `{"command", "status", "blocks": [{"file", "section", "state"}]}` and exits 0. On a bad argument it prints nothing on standard output and exits non-zero. It is standard library only, writes nothing, and runs only the read-only `git remote get-url origin` and `git rev-parse --git-path hooks`.

## Goals / Non-Goals

**Goals:**

- Reuse the repo-info pattern so the two features behave alike: no-parameter endpoint, own query, cache dropped by refresh.
- Keep every template rule in the toolkit; the Ledger only validates the report's shape.

**Non-Goals:**

- Running `/jois-init:*` from the dashboard, or any write to a project.
- A setting for the check's location, or support for a Claude config folder outside `~/.claude` (the rest of the backend assumes `~/.claude` too).
- Showing the full block list, including current blocks, in the panel.

## Decisions

### A separate endpoint, service and runner

`GET /api/projects/init-status` returns `{"statuses": [{"path", "opsx": {"status", "blocks"}, "docs": {"status", "blocks"}}]}`, one entry per known project in the order of `claude_projects.load_projects()`. The status is the check's own value (`up-to-date`, `outdated`, `not-set-up`, `not-applicable`) or `unknown`. `blocks` is the check's list passed through unchanged, and empty when the status is `unknown`.

The pieces mirror repo info: `app/infra/init_check_cli.py` runs the script through an injected `run`, `app/services/project_init_service.py` holds the cache and the thread pool, and `app/schemas/projects.py` gains `project_init_item`. A domain dataclass `ProjectInitStatus` (with an `InitCheck` per command) sits in `app/domain/project_init.py`. The layer rule (`test_layers.py`) lets `infra` import only `core`, so the runner answers in its own small `InitReport` and `ReportBlock` types, as `repo_cli` does with `OpenCounts`, and the service maps them to the domain types.

Folding the statuses into `/api/projects/repos` was rejected. The two lookups fail and cost differently: `gh` is network-bound and can be signed out, the check is local. One slow source would then hold back the other's cells.

### Run the check with the backend's own interpreter

The runner calls `[sys.executable, <script>, <folder>, <command>]` with `creationflags=NO_WINDOW`, a 20 s timeout, and `cwd` set to the project folder. The check is standard library only, so the backend's Python (the `api/.venv` interpreter in a checkout, the installed copy's interpreter otherwise) can run it.

A bare `python` from `PATH` was rejected because it may be missing, or be a Store alias that opens a window.

### Validate the report, never interpret it

The runner accepts the output only when it parses as a JSON object, when `command` matches the one asked, when `status` is one of the four known values, and when `blocks` is a list of objects with a string `file`, a string-or-null `section` and a `state` of `current`, `stale` or `missing`. Anything else becomes `unknown`. A status value the Ledger does not know, from a newer toolkit, also becomes `unknown` rather than a guessed label.

Failures are logged with `log_event` as `init_check.failed`, `init_check.nonzero_exit` and `init_check.unreadable_output`, with the folder's last name only, as `repo_cli` does. A missing script is not logged per project. The service checks once per lookup that the file exists, and answers `unknown` for every project without spawning anything.

### Cache per project, both commands together

One cache entry per project path holds both commands' results. It lives 300 s, or 60 s when either command is `unknown`, so installing the toolkit shows up within a minute. `clear_cache()` is called from `POST /api/refresh` next to `project_repo_service.clear_cache()`. The pool uses 4 workers, as repo info does. Each worker runs the two commands for one project one after the other.

### Frontend: its own query and two plain-text columns

`useProjectInitStatus()` queries the endpoint with the same 300 s stale time as `useProjectRepos()`. The refresh mutation invalidates its key along with `projectRepos`. `ProjectsList.tsx` joins it by path and adds `OpenSpec` and `Docs` columns after `PRs`, with low priority like Source, Issues and PRs, so narrow layouts drop them first. One label map turns each status into its text: `not-applicable` reads "No OpenSpec" for opsx and "No wiki" for docs. A missing entry, or a query that has not loaded or failed, shows `--`.

`ProjectDetailPanel.tsx` reads the same query and, when any block is `stale` or `missing`, shows an "Init status" section. It has one sub-list per command (OpenSpec, Docs), and each line names the file, the section in parentheses when not null, and the state. Nothing is shown when no block needs a re-init. The section is not gated on `is_local`, because it only reads.

## Risks / Trade-offs

- [The check's JSON contract changes in a later toolkit] → The strict shape validation turns an unknown shape into Unknown instead of wrong labels. The contract is pinned by the runner's tests.
- [Many projects make the first load slow; each check starts a Python process] → The pool of 4 workers and the 300 s cache bound it. The table never waits, because the query is separate.
- [A project folder that no longer exists] → The check exits non-zero or reports oddly, and the cells show Unknown. That is acceptable for a stale entry in Claude Code's config.
- [The Claude config folder is moved with `CLAUDE_CONFIG_DIR`] → The check is not found and every cell shows Unknown. This matches the rest of the backend, which reads `~/.claude` directly. It is noted in the wiki.

## Migration Plan

This is an additive endpoint and UI. A machine without the toolkit, or with an older toolkit that has no `check/` folder, shows Unknown until the toolkit installer is re-run. No rollback steps beyond reverting the change.
