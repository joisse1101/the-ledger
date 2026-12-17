# Backend: API routes

This page lists every `/api/*` route the backend serves, and explains the app, its command line and the rules shared by all routes. Read it to learn what a route takes and returns, and which routes only a local request may use.

A local request is one made from the machine running the app. The exact test is in [Security](Security.md).

## The app

### Entry points

`api/app/main.py` is the ASGI app: the middleware, `lifespan`, and one router per file in `api/app/routers/`. `api/app/cli.py` is the command line. Run it as a module from `api/` (`python -m app`), so that `app` is importable.

### Command line

The form is `python -m app [--host] [--port] [--frontend-port] [--reload]`. The environment variables are `LEDGER_HOST`, `LEDGER_PORT` and `LEDGER_FRONTEND_PORT`. The default host is `127.0.0.1` and the default port is `8501`.

It always binds loopback only now. `--frontend-port` only controls the printed frontend link.

`--lan` is still recognized by the parser. `--lan` exits with an error that points at the gateway (`gateway/`) instead of binding `0.0.0.0`. The gateway container is the only thing that ever grants LAN access. See [Setup and run](../Contributing/Setup-And-Run.md).

### Reload (dev only)

`--reload` has no environment variable. It restarts the process on any saved change under `api/`. It hands uvicorn the import string `"app.main:app"` instead of the already-built `app` object. Only the string form lets uvicorn re-import the module fresh per restart.

That is also why `lifespan` builds Remote mode's lifecycle when `main()` has not. The reload subprocess re-imports the module without ever calling `main()`.

### What a route handler does

A route handler only parses the request. It calls a function in `api/app/services/`. It shapes the response with `api/app/schemas/`.

The services raise the domain errors in `api/app/services/errors.py`. `api/app/routers/errors.py` turns them into 403, 404, 409, 422, 500, 503 or 507.

### Startup and refresh (`lifespan`)

`lifespan` calls `snapshot.startup()` in a worker thread on start. It runs a 10-minute `refresh_loop()` for as long as the process is up. Both go through a process-wide `refresh.lock` (`api/app/refresh.py`). `POST /api/refresh` shares that lock. So a scan, which can take seconds on a big history, is never triggered twice at once.

### What it serves

A dev copy serves `/api/*` only: no HTML, no static assets. The frontend is a separate process (`vite dev` or `vite preview`). See [Frontend API layer](../Frontend/Api-Layer.md).

The installed (stable) copy also serves the built page. `create_app()` in `api/app/main.py` builds the app. When the role is stable and `web/dist/index.html` exists, it mounts `BuiltPage` at `/` after every router. A request for a built file gets that file, and any other GET or HEAD gets `index.html`, so a client-side route such as `/sessions/abc` reloads correctly. `/api` and everything under it never falls through to the page: an unknown API path is a 404. A stable copy without a build, and every dev copy, serves no page. The role comes from `api/app/core/instance.py`. `create_app` takes `stable` and `dist_dir` so tests can use a fake `dist` folder.

## Middleware

`GZipMiddleware` and `SecurityMiddleware` wrap every route. `SecurityMiddleware` is added first, so it is outermost: nothing else runs for a refused request.

There is no `CORSMiddleware` at all. The frontend only ever calls relative `/api/...` paths. Those go through `vite dev`'s proxy, `vite preview`'s proxy, or the gateway's proxy. So no browser page is ever served from a different origin than the one it calls. The backend never receives a legitimate cross-origin request to allow. `test_main.py` asserts no `CORSMiddleware` is registered.

## Routes

### Meta and Remote mode

#### `GET /api/meta`

Returns `{refreshed_at, is_local, remote_mode: {enabled, expires_at, state, step, reason}, relay_hook_seen}`. `state` is `off`, `starting`, `ready` or `failed`.

`relay_hook_seen` is true once any prompt has been registered (relayed or portal) since the backend started, or while the session host lists a running session. Auto-approve controls wait for `relay_hook_seen`.

`is_local` is `security.is_local(request)` for this request. So the frontend can hide controls a remote device cannot use.

#### `POST /api/remote-mode`

Body is `{enabled}`. Local requests only: 403 otherwise, token or not. It starts or stops the whole of Remote mode: Docker, frontend and gateway.

Turning it on makes this session's access token. Turning it off discards the token. It returns at once with the new `remote_mode`. Clients follow that in `/api/meta` while it is `starting`.

#### `GET /api/remote-mode/qr`

Returns `{svg, display_url, expires_at, addresses}`. It is the sign-in QR. The QR encodes this Remote session's token; `display_url` does not. `addresses` holds one entry per usable IPv4 address of this machine, `{kind, address, display_url, svg}`, where `kind` is `tailscale` (inside 100.64.0.0/10) or `lan`. Tailscale addresses come first and the rest keep discovery order. Each entry has its own `svg`, because each code embeds the token. The top-level `svg` and `display_url` are the first entry's, so older readers such as the desktop widget keep working. Local only. 409 unless Remote mode is `ready`, or when the machine has no network address.

#### `POST /api/refresh`

It drops the cached repo lookups, so the next `GET /api/projects/repos` re-reads `gh`. It also drops the cached init statuses, so the next `GET /api/projects/init-status` runs the check again. It forces a `locked_refresh()`. It returns the new `refreshed_at`.

### Live sessions and prompts

#### `GET /api/live`

Returns `{sessions: [...]}` from the shared `LiveSnapshot` (see `live_snapshot.py`). It sweeps stale prompts first. Each session carries and gains these fields:

- `status`: the typed session status, one of `working`, `working-in-background`, `needs-you`, `your-turn`, `handed-over`, `ended`, `unknown`. It is never the registry's raw word. See [Live sessions and prompts](Live-Sessions-And-Prompts.md#session-status).
- `status_label`: the status as words, such as "Needs permission" or "Has a question"; the raw text for `unknown`.
- `status_raw` and `waiting_for`: the registry's own `status` and `waitingFor` text, for display only.
- `quiet_minutes: int | null`: whole minutes of transcript silence, set only on a `working` or `working-in-background` session past the Quiet threshold (a setting, 30 minutes by default).
- `pids`: every process id running the session, the winning entry's `pid` first. Each session id appears once in `sessions`, even when two registry entries share it (see [Live sessions and prompts](Live-Sessions-And-Prompts.md)).
- `git_branch`, from `ledger.db`, `""` when unknown.
- `compact: {state, since} | null`.
  - `ok` is under 45 minutes, `should` is 45-55, `needs` is beyond.
  - It is measured from the later of `started_at` and the latest activity.
  - `since` is that moment in UTC.
  - It is `null` without a start time.
- `pending_decision: {id, tool_name, tool_input} | null`.
  - That is its oldest pending prompt.
  - It is always `null` for a non-local request while Remote mode is off.
- `auto_approve: bool`.
- `auto_approve_by: string | null`, the name of the paired device that switched it on, or `null` for the PC, for off, or for a device no longer paired.
- `last_auto_approved: {tool_name, at} | null`.
- `terminal_id`, only on a session a portal terminal runs. It is the portal session's id, which is not the Claude session id (a resume keeps the original one), so a Live item is linked by comparing `session_id` with each running portal session's `claude_session_id`. The route asks the session host only when `api/.ledger/terminal-host.json` exists, so it never starts the host, and any host error just leaves the field out.

The `auto_approve`, `auto_approve_by` and `last_auto_approved` fields are visible to every client.

#### `POST /api/sessions/{id}/auto-approve`

Body is `{enabled}`. A local request is taken as it is. Another device must send a valid `x-ledger-device` credential and Remote mode must be ready, else 403 (a token alone is not enough). The caller is recorded as the owner of the switch-on. 404 unless the session is live. Returns `{auto_approve}`.

Turning it on also approves the session's already-pending plain prompts. See [Live sessions and prompts](Live-Sessions-And-Prompts.md).

#### `GET /api/sessions/{id}/pending-decision`

Returns `{pending_decision}`. It follows the same visibility rule as `/api/live`. The Live control view polls it.

#### `POST /api/sessions/{id}/decisions`

Relay hook only: local requests only, 403 otherwise. Body is `{tool_name, tool_input, portal?}`. It registers the prompt and holds the request open until the prompt is answered, cleared or times out. With `portal: true` (a portal session's prompt) there is no timeout, and the prompt is withdrawn when the caller disconnects.

It then returns `{decision: "allow" | "deny" | "answer" | null, ...}`. `null` means "no answer", and the hook then prints nothing.

#### `POST /api/sessions/{id}/decisions/{prompt_id}/answer`

It is the dashboard's answer. The body is one of:

- `{decision: "allow", always?: bool}`
- `{decision: "deny", reason?}`
- `{decision: "answer", answers: {"<question>": string | string[]}}`

`always: true` only goes with `allow` (else 422). For a portal prompt it adds `always: true` to the decision the held request returns, which the session host turns into "allow and add the rule the session suggests". A relayed (non-portal) prompt ignores it.

It fails in three ways:

- 403 for a non-local request unless Remote mode is on.
- 409 if the prompt is gone (answered or cleared elsewhere).
- 422 if the shape does not fit the prompt kind. For 422: answers must cover exactly the questions asked, and lists are only for multi-select.

#### `POST /api/sessions/{id}/open-repo`

It opens the session's `cwd` in VS Code on the host. The `cwd` comes from the live registry, never a request parameter. 404 unless the session is live. Token-gated like any other non-GET. It has no Remote-mode or locality requirement.

#### `POST /api/sessions/{id}/focus-terminal`

It brings the VS Code window the session runs in to the front on the host. The window is found from the terminal link the lineage hook recorded (see [Hooks](../Services/Hooks.md#terminal-link)), never from the request. It answers `{"focused": id}`.

- 403 for a non-local request, whatever the token.
- 404 unless the session is live.
- 409 `{state: "no_terminal", reason}` when no window could be focused. `reason` is `no_link` (nothing recorded), `process_gone` (the recorded VS Code process is gone or is another process now) or `no_window` (no window matched the session's folder, or Windows refused to bring it forward). The Timeline then opens the Resume dialog.

### Transcripts and sessions

#### `GET /api/transcripts`

Parameters are `q`, `project[]`, `version[]`, `branch[]`, `worktree[]`, `range`, `months[]`, `status`, `flagged_only`, `sort`, `dir`, `limit` and `offset`. `range`, `months[]`, `status` and `flagged_only` mean the same as on `GET /api/timeline` (a window on `updated_at`, `ongoing`/`completed`/`handed-over`, an open flagged issue); a bad value is 422, and without them nothing is narrowed. Each item also carries `status`, `status_label` and `quiet_minutes`, worked out by `timeline.session_status` (the Timeline card's rule): not live is `ended`, idle with a handover is `handed-over`. The status and flag lookups run for every candidate only when `status` or `flagged_only` is set; otherwise only for the page's rows. It returns paged items, `total`, and the filter `options`, via `transcript_query.py`. Each item's `live` flag comes from the same `LiveSnapshot`'s live-ID set. Each item also carries `parent_session_id`, `subagent_count` and `child_count`. The list leaves out every session whose parent is still in `ledger.db` or `history.db`, so `total` and paging count top-level sessions and orphans only. An orphan is a child whose parent is in neither store, for example a deleted one. It gets a top-level row with a null `parent_session_id`. The MCP `list_sessions` tool lists every session instead.

#### `GET /api/sessions/{id}`

Returns the recap plus `SessionDetail` JSON. The recap carries `first_prompt` and the CLI `version`. The body also carries `parent` (`session_id` and `title`, or null), `subagents` (a tree: each node has its own `children`), `children` (session summaries shaped like list items) and `total_with_children`. That total is the session's own cost plus its child sessions' costs at every depth. Subagents are not added, because a session's own cost already includes them. `SessionDetail` holds turns, compactions, attribution, and `breakdown`. `breakdown` is `snapshots` of estimated startup categories, plus per-response `turns` of growth by tool and a remainder. `breakdown` can be `null`. Otherwise it returns `readable: false`.

`id` is validated against `^[A-Za-z0-9-]{1,64}$` at the route. `cwd` is resolved server-side from the live registry or the transcripts snapshot. `cwd` is never a request parameter.

#### `GET /api/sessions/{id}/helpers`

Returns `subagents` (the tree) and `children` (session summaries) of a recorded session, from SQLite only, so expanding a row never re-parses a transcript. `id` is validated like the detail route's, so a malformed one is 422. 404 when no transcript row exists for it.

#### `DELETE /api/sessions/{id}`

Local requests only: 403 otherwise. A valid token does not authorize a delete.

409 if `live.is_live_now(id)`. That is a fresh registry read, not the snapshot that is up to 1 second old. So a session that just started cannot be deleted on stale data.

404 if unknown. Otherwise it calls `claude_transcripts.delete_transcript` under the refresh lock. That removes the transcript file, the session's `<session id>/` folder (subagent transcripts and tool results) and its transcript and subagent rows in both stores. Child sessions are kept: their link now names a missing session, so they list as top-level orphans. It then calls `session_log_store.purge_session`, which deletes the session's rows in the log tables (checkpoints, handovers, the last handover failure, issue links and pending portal starts). The flagged issues stay, only unlinked. See [History store](History-Store.md#the-session-log).

### Timeline and session log

The code is `api/app/routers/session_log.py`, `api/app/services/session_log_service.py` and `api/app/domain/timeline.py`. The tables are in [History store](History-Store.md#the-session-log). Reads follow the usual access rules. Every write below needs a local request, like the delete routes: any other caller gets 403, even with a token.

#### `GET /api/timeline`

Returns `{cards, counts, range, months}`, one card per session whose last update is in the window, newest first. Query parameters:

- `range`: `day`, `week` (the default) or `month`, counted back from now.
- `months`: repeatable `YYYY-MM` (UTC). It replaces `range`.
- `project`: repeatable, matches a session's project name.
- `status`: `all` (the default), `ongoing` (every status but ended and handed over), `completed` (ended) or `handed-over`.
- `flagged_only`: keep only sessions with an open flagged issue.

A bad value is 422. A card has `session_id`, `title`, `project`, `git_branch`, `worktree`, `started_at`, `updated_at`, `why` (the first prompt, cut at 400 characters), `status`, `status_label`, `quiet_minutes`, `latest_checkpoint` (`id`, `created_at`, `summary`, `state`, `source`, plus `error` when `state` is `failed`, or null), `checkpoint_count`, `flag_count` (linked issues not closed) and `handover` (`created_at`, `pointer`, or null) and `handover_failure` (`created_at`, `error`, or null: the last failed attempt, while the session is still `your-turn` and unchanged since). A session in the live registry takes its typed status from it, and an idle one whose handover is newer than its last change is `handed-over`; any other session is `ended`. `counts` has one entry per status over the cards that pass every filter except `status`.

#### Progress report

`GET /api/progress-report` is built by `progress_report_service.get_report` from the Timeline cards, so it covers the same sessions as `GET /api/timeline` for the same filters (`range`, `months`, `project`, `status`, `flagged_only`). Extra parameters: `include_ongoing` (default false) adds a Still going list per project, and `group_by` is `project` (the default: one section per project, A to Z) or `time` (one "All projects" section). A bad value is 422.

It returns `{range_label, markdown, projects, completed_count, ongoing_count}`. Each project has `name`, `completed` (newest first: `session_id`, `title`, `why`, `project`, `git_branch`, `completed_at`, `when`, `status`, `outcome`, `outcome_text`) and `ongoing` (`session_id`, `title`, `status`, `status_label`, `quiet_minutes`, `note`, ...). A task is completed when its session is Ended or Handed over; every other status is ongoing. `markdown` is the one text of the report, written by `api/app/domain/progress_report.py`; the dashboard's Copy as text and the MCP tool `get_progress_report` both hand out exactly this string. Times in it follow the server's local time zone.

`outcome` is the pull request of the session's branch: `{kind: "pull-request", number, state, url}` with `state` `merged`, `open` or `closed`, or null. `outcome_service` runs `gh pr list --head <branch> --state all` in the session's own folder (taken from its transcript, never from the request) through `RepoCli.pr_for_branch`. A merged pull request wins over an open one, an open one over a closed one. A session without a branch, or on `main`, `master` or `HEAD`, has none. Answers are cached for 5 minutes (1 minute when there was none or `gh` failed), a report looks up at most 30 branches, and a failure of `gh` leaves the outcome null; it never fails the report.

`GET /api/sessions/{id}/outcome` returns `{outcome}` for one session with the same lookup, for the Result row of an Ended Timeline card. An unknown session is 404.

#### Checkpoints and handovers

- `GET /api/sessions/{id}/checkpoints` returns `{checkpoints}`, newest first.
- `POST /api/sessions/{id}/checkpoints` takes `{summary, source, state, through_line, error}` and returns the row. An `ok` checkpoint needs a summary. An unknown session is 404.
- `POST /api/sessions/{id}/checkpoints/retry` writes the session's summary now (local requests only). It runs the same job as the hourly one for that session and returns the new checkpoint, `ok` or `failed`. A session with no new text since its last good checkpoint is 409 `Nothing new to summarise`; an unknown session is 404. See [Live sessions and prompts](Live-Sessions-And-Prompts.md#checkpoint-summariser).
- `GET /api/sessions/{id}/handover` returns the latest handover, or 404.
- `POST /api/sessions/{id}/handover` takes `{text, pointer}` and returns the row.
- `POST /api/sessions/{id}/handover/retry` writes the handover now (local requests only): it asks Sonnet at once, ignoring the wait, and returns the saved row. It is 409 with the reason when Claude fails or the session is not `your-turn`, and 404 for a session that is not running. See [Live sessions and prompts](Live-Sessions-And-Prompts.md#handover-writer).
- `POST /api/sessions/{id}/resume-from-handover` takes `{cols, rows}` and nothing else (local requests only, CSRF header required) and starts a fresh portal session in the folder the session ran in, with its latest handover sent as the first message. It returns the session row plus `seeded`. It is 404 without a handover, 403 for a folder that is not a start target or a request from another device, and 422 for a folder that no longer exists.

#### Flagged issues

- `GET /api/issues` returns `{issues}` newest first, filtered by `status` or `session_id`. Each has `sessions` (id, role, linked time, plus the session's `title`, `status`, `status_label` and `project`) and `found_in`. Before answering it links each session started for an issue (see start-session below) once the session host reports its Claude session id.
- `POST /api/issues` takes `{kind, title, description, repo, session_id, issue_url}`. `session_id` is linked as where it was found.
- `PATCH /api/issues/{id}` takes `{status, issue_url}`.
- `POST /api/issues/{id}/sessions` takes `{session_id, role}` (`found` or `working`, default `working`).
- `POST /api/issues/draft` takes `{note, session_id}` and returns `{title, prompt, issue_body}`, made without a model from the note and the session's title, project, branch and first prompt (`api/app/domain/issue_draft.py`). It saves nothing. 422 for an empty note, 404 for an unknown session.
- `POST /api/issues/{id}/start-session` takes `{target_id, prompt, new_worktree, cols, rows}` and no path. It starts a portal session in the start target (creating the worktree first when `new_worktree` is given), sends `prompt` as its first message, sets the issue to `started` and returns `{session, issue}`. The session row has `seeded`. 404 for an unknown issue or target, 422 for an empty prompt, 409 at the session limit.
- `POST /api/issues/{id}/write` takes `{target_id, title, body}` and runs `gh issue create` in the start target's folder. On success the issue becomes `written` with its `issue_url` and the target's label as `repo`. 409 when `gh` fails (missing, signed out) or the issue was written already; the issue is then unchanged.

`POST /api/issues`, `PATCH`, `draft`, `start-session`, `write` and the link route are local requests only: 403 for another device even with a valid token.

### Projects

#### `GET /api/projects`

Returns `{projects: [...]}`.

#### `GET /api/projects/repos`

Returns `{repos: [{path, host, url, issues, prs}]}`, one per known project. Every field after `path` is `null` when unknown. Unknown means no `origin`, not a GitHub repo, or `gh` missing or signed out.

It takes no parameters. So `git` and `gh` only ever run in the known projects' folders. The code is `api/app/services/project_repo_service.py`, via `api/app/infra/repo_cli.py`. It is cached per project for 5 minutes, or 1 minute when incomplete.

#### `GET /api/projects/init-status`

Returns `{statuses: [{path, opsx, docs}]}`, one per known project, where `opsx` and `docs` are each `{status, blocks}`. `status` is the toolkit check's own value: `up-to-date`, `outdated`, `not-set-up` or `not-applicable`. It is `unknown` (with `blocks: []`) when the check is not installed, exits with an error, runs past 20 seconds, prints output that is not a valid report, or reports a status this app does not know. `blocks` is the check's list of `{file, section, state}`, passed through; `section` may be `null` and `state` is `current`, `stale` or `missing`.

It takes no parameters, so the check only ever runs in the known projects' folders and writes nothing. The code is `api/app/services/project_init_service.py`, via `api/app/infra/init_check_cli.py`. That module runs `check_init.py` from `~/.claude/skills/jois-init-docs-templates/check/` with the backend's own Python. It is cached per project for 5 minutes, or 1 minute when either command is `unknown`. A moved Claude config folder (`CLAUDE_CONFIG_DIR`) is not followed, so every status is `unknown` there.

#### `DELETE /api/projects?path=`

Local requests only, like the session delete. 404 unless `path` exactly matches a known project. Then it runs `delete_project` and `delete_project_transcripts`.

### Files (the drop folder)

Every `/api/files*` route is 403 while Remote mode is off, local requests included (`_require_file_drop`).

#### `GET /api/files`

Returns `{files: [{name, size, modified}]}` for the drop folder, newest first.

#### `PUT /api/files?name=`

The raw request body is streamed to disk (`file_drop.save_async_stream`). It never overwrites: it adds a ` (1)` or ` (2)` suffix. No partial file is left after a failure. 507 when the disk is full.

#### `GET /api/files/{name}`

Returns the file as an attachment, with range requests. It needs the bearer token like any other non-local request.

#### `POST /api/files/{name}/download-link`

Returns `{url}` for a single-use, 60 second link to that one file. 404 if the file is not there. A browser download cannot send the bearer header, so the page asks here first.

#### `GET /api/files/download/{ticket}`

It redeems the link and streams the file, `no-store`. 403 for an unknown, used or expired ticket. It is the one request that needs no bearer token. `security.py` matches this path shape only; the ticket is the credential.

#### `DELETE /api/files/{name}`

Local requests only, like the other deletes.

#### The drop folder itself

The folder is `api/.ledger/transfer/` (gitignored), or `LEDGER_TRANSFER_DIR` if set. Its logic lives in `api/app/infra/file_drop.py`, which has no web imports. That module also holds `DownloadTickets`.

The routes never accept a path, only a bare file name. `file_service.py` logs the events `file_drop.upload`, `file_drop.download`, `file_drop.delete`, `file_drop.link_issued` and `file_drop.ticket_refused` with the file name, never the contents, the ticket or the link. The list route logs nothing of its own. The events are described in the [Files entry of the logging catalog](Logging.md#files).

### Devices (pairing)

How pairing works is in [Security](Security.md). Times are POSIX seconds.

#### `POST /api/devices/pair-requests`

Body `{name, public_key_jwk}`. Needs the token when not local. Returns `{id, name, short_code, status, device_id}` with `status: "pending"`. 422 for a bad name or a key that is not a public P-256 JWK.

#### `GET /api/devices/pair-requests/{id}`

The waiting device polls this. Same shape; `device_id` is set once `approved`. 404 after the ten minute lifetime.

#### `POST /api/devices/pair-requests/{id}/approve` and `/reject`

Local requests only: 403 otherwise, even with a valid token and credential. Approve returns the new device; reject returns `{rejected}`. 404 for an unknown, expired or already decided request.

#### `GET /api/devices`

Returns `{devices: [{id, name, paired_at, last_seen, sessions}], pending: [...]}`. `sessions` is the portal sessions the device has open (taken from the open terminal connections). A local request also gets `pending`; another device needs a valid `x-ledger-device` credential (403 without) and gets `pending: []`.

#### `DELETE /api/devices/{id}`

Local requests may revoke any device; another device only itself, proven by its credential (403 otherwise). 404 for an unknown device.

#### `GET /api/devices/challenge`

Returns `{nonce, expires_at}`: single use, 60 seconds.

#### `POST /api/devices/proof`

Body `{device_id, nonce, signature}`. Returns `{credential, expires_at}` (one hour), or 403 for any failure.

### Terminals (portal sessions)

How a portal session works is in [Live sessions and prompts](Live-Sessions-And-Prompts.md). The code is `api/app/routers/terminals.py`, `api/app/routers/terminal_relay.py`, `api/app/services/terminal_service.py` and `api/app/services/terminal_target_service.py`. Every route takes a local request as it is, even with Remote mode off. Another device must also send a valid `x-ledger-device` credential and Remote mode must be ready, else 403. `started_by` is `local` or the device id.

#### `GET /api/terminals/targets`

Returns `{targets: [{id, label, kind, path, project_path, has_live_session}]}`: the listed projects and their worktrees. `has_live_session` is true when a live session runs in the target's own folder (compared without regard to case or slash style). The server computes it because clients never receive a live session's folder; the Terminals page uses it to warn before a Continue start.

#### `GET /api/terminals`

Returns `{sessions: [...], running, max_running}`, one list for every Claude Code session worth showing. This starts the session host if it is not running. `running` is the number of portal sessions whose status is `running`, counted from the same host answer as the rows (`terminal_service.list_with_counts`). `max_running` is the saved limit (`terminal_max_sessions`). The Terminals page uses them to show "N of M sessions running on this PC" and to disable New session and Resume at the limit. Each row has an `origin`:

- `portal`: a session the host runs. It keeps its host fields (`id`, `target_id`, `label`, `cwd`, `started_at`, `started_by`, `viewers`, `status`, `exit_code`, `ended_at`, `ended_by`, `crash_tool`) and gains `session_id` (the Claude session it runs, its `claude_session_id`, or `null` while that is not known yet), `folder_exists` and `changes`. Its host fields also include `permission_mode` (the session's current permission mode, for example `default` or `acceptEdits`). `ended_by` says how an exited session ended: `user` (End session was used), `crash` (Claude exited with a non-zero code on its own) or `null` (a clean exit, or still running). `crash_tool` is set only for a crash: the tool call that had no result yet, as `{tool_use_id, name, summary}`, else `null`. The summary is the Bash command cut to 80 characters, or the tool's name.
- `terminal`: a session that runs, or ran, in the user's own console. It has `id` (equal to `session_id`), `session_id`, `label`, `status`, `started_at`, `ended_at`, `folder_exists`, `changes`, `model` (always null) and `task_count` (always 0), and no `exit_code`, because nothing watches that process. It has no `permission_mode`, because the portal does not know the mode of a console session. A `portal` row's `model` is the host's value (null before the first reply) and its `task_count` is the number of listed tasks still running or waiting, 0 once the session has ended.

Every row has `changes`: `{files, added, removed}`, the files changed and lines added and removed by the session folder's uncommitted changes (`git diff HEAD --shortstat`, so staged and unstaged edits count and untracked files do not). A clean work tree gives zeros, `{files: 0, added: 0, removed: 0}`, so a client can tell it from a folder that is unknown. `changes` is `null` when the folder is missing, is not a git work tree, git fails or git takes longer than 5 seconds; none of these fails the list. The helper is `api/app/infra/git_diff.py`. `terminal_service` keeps each folder's answer, a failure included, for 15 seconds, so listing runs git at most once per folder in that time.

A session a portal terminal runs is listed once, as its portal row. Ended terminal sessions come from a ten-minute in-memory memory (`api/app/domain/session_memory.py`) fed by every refresh of the live snapshot. A backend restart forgets it, so the ended rows disappear then; their transcripts remain.

A Live item is linked to its portal terminal by Claude session id alone (`terminal_service.link_terminals`), so a resumed or continued session is linked like a new one. A portal row also hides the remembered ended session it ran, by that id.

#### `POST /api/terminals`

Body `{target_id, mode?, permission_mode?, new_worktree?, cols?, rows?}` and nothing else: a `path` or `cwd` field is 422. Returns the new session.

`permission_mode` is the permission mode the session begins in: `default`, `acceptEdits`, `plan` or `bypassPermissions` (shown in the page as Auto-approve). Omitted, the host's default applies. Any other value is 422. `bypassPermissions` skips every question, so it is refused with 403 ("Only the PC running the Ledger can start a session in Auto-approve mode.") for any caller but the PC, before a worktree or a process exists. The mode reaches the host as the `permission_mode` of its start request, and a start that resumes (Continue) carries it through too.

`mode` is `new` (the default) or `continue`; `resume` is not a start mode (use `POST /api/terminals/resume`), so it is 422. `new` starts a fresh session. `continue` finds the folder's most recent session id (its newest transcript, else a live session in that folder) and then takes exactly the path of a resume by id, described below. A folder with no previous session is 404 ("no previous session"). The host only ever receives `new` or `resume`.

The session host publishes a protocol number in its info file. A host older than the Agent SDK host that still runs sessions cannot be replaced, so a start against it is refused with 409 and a message to end its sessions or restart the host (Stop-Ledger, then Start-Ledger).

`new_worktree` is `{name, type}`; the server then creates `.trees/<name>` on a new branch `<type>/<name>` in the project's repository and starts the session in it. `target_id` is the project. A project that is itself a worktree creates under its parent repository. `name` is 1 to 60 letters, digits, `-` or `_`; `type` is 1 to 20 of the same and must not start with `-`. The server builds the path and branch and runs `git worktree add` as an argument list with a timeout.

Statuses for a start:

- 403: `permission_mode` is `bypassPermissions` and the caller is not the PC.
- 404: unknown target id.
- 409: the limit is reached (`"<n> of <limit> portal sessions are running. The limit is set in Settings, under Terminals."`), the host is older and busy, the worktree folder or branch already exists, or the session runs outside the portal (see Resume).
- 422: a bad name, type, mode or `permission_mode`, `.trees` is not a recognized worktree folder, or the target's folder is gone ("That folder no longer exists."). The folder is checked before the host is called, because the host's own answer for a missing folder is a generic spawn failure.
- 500: git failed (its message is returned) or `claude` failed to start.
- 503: the host cannot be reached. When it did not start in time, the message points to `terminal-host.log` in the `.ledger` folder (no absolute path), which holds the host's output (see [Setup and run](../Contributing/Setup-And-Run.md)).

If the start fails after the worktree was created (for example at the limit), the worktree is kept and the message names its path.

A failed start's JSON body is `{detail, ...}`, and these refusals add a stable `reason` key so a page need not match the message text (`api/app/services/errors.py`, `with_reason`):

- `folder_missing`: the 422 above.
- `worktree_exists`: the 409 for a worktree folder or branch that already exists.
- `limit`: the 409 for the session limit.

The `reason` survives the "worktree was kept" rewrite of the message. Other refusals have no `reason`. A 409 `running_elsewhere` body carries `state` and `session_id` instead.

#### `POST /api/terminals/resume`

Body `{session_id, cols?, rows?}` and nothing else. Opens the session in the portal. If a running portal session already runs that Claude session, its record is returned and nothing starts (no limit check, no folder check). Otherwise the server finds the folder itself, from the live registry, the ended-session memory or the transcript, and the client never sends a path. The folder must equal or sit inside a current start target; the guard root is that target's project. Claude finds sessions by folder, so the session resumes in the exact original folder, with the same session id. The start carries the `terminal_max_sessions` setting as its limit.

- 404: the server does not know the session.
- 403: its folder is not inside any listed project or worktree.
- 422: the id is not a UUID, or the folder no longer exists (`{detail: "That folder no longer exists.", reason: "folder_missing"}`, the same refusal a start gets). Nothing is launched.
- 409 `{detail, state: "running_elsewhere", session_id}`: a live process the portal did not start runs the session. Nothing starts and the portal never stops that process.
- 409 `{detail}`: the limit message above, or the old busy host.

`POST /api/terminals` with `mode: "continue"` ends in the same path and the same statuses, so its 409 `running_elsewhere` body carries the `session_id` the client should guide the user about.

#### `POST /api/terminals/{id}/start-fresh`

Body `{cols?, rows?}` and nothing else (a `path` is 422). For a session whose folder was removed: `{id}` is a portal session id or a Claude session id. The server reads the folder from its own records, finds the listed project that holds it, and starts a new empty session there (`new`, no resume, the default permission mode, under the `terminal_max_sessions` limit). The old session is untouched. The answer is the new portal session record, as for resume. Statuses: 404 unknown session, 403 folder outside every listed project, 422 `folder_missing` when that project folder is gone too, 409 reason `limit` at the limit.

#### `GET /api/terminals/sessions/{id}/state`

Where a Claude session runs, for the dialog that guides a resume. Same access rules as every terminal route. Returns `{state, portal_id?, folder, folder_exists, running, max_running}`:

- `state` is `in_portal` (a running portal session runs it; `portal_id` is that session's id), `running_elsewhere` (a live registry entry with a living process that the portal did not start) or `ended`. A registry file whose process is dead counts as `ended`.
- `folder` is the session's recorded folder: from the live registry, else the remembered ended sessions, else its transcript. It is `null` when none of them knows it.
- `folder_exists` is whether that folder is still on disk.
- `running` is the portal sessions running now and `max_running` is the setting.

#### `DELETE /api/terminals/{id}`

Ends the session and every process it started. The host first asks Claude to quit as a user would (Ctrl-C, then `/exit` and Enter), so Claude shuts down cleanly and its session leaves the Live list like any other. Only if Claude still runs after 10 seconds does the host kill its process tree. The request can therefore take up to about 11 seconds. 404 for an unknown id. Returns the session, now `exited`.

#### `POST /api/terminals/{id}/ticket`

Returns `{ticket, expires_at}` (POSIX seconds): single use, 30 seconds, bound to the session and the caller. 404 for an unknown session.

#### `GET /api/terminals/{id}/history`

The saved conversation of a portal session, read from its transcript through `message_service` (the reader the MCP tools use). `{id}` is the portal id; the route resolves it to the session's current Claude session id. Query: `before` (a position, 0 or more; leave it out for the newest page) and `limit` (1 to 200, default 200; more is 422). Returns `{entries, next_before}`: `entries` are oldest to newest within the page, each a message (`role`, `kind` of `text`, `tool_use` or `tool_result`, `timestamp`, `text`, `name`, `input`, `truncated`, and `tool_use_id` on a tool call and its result when the saved file has one) with the `uuid` of its transcript entry, which the page uses to merge history with live events. `next_before` is the `before` value that fetches the next older page, or `null` when the page reaches the start. A position counts messages from the start of the transcript, so it stays valid while the conversation grows. The file is streamed and only the page is kept in memory. Same access rules as every terminal route. 404 for an unknown id or a session with no Claude session id yet; a transcript not written yet gives an empty page.

#### `GET /api/terminals/{id}/changes`

The files a portal session changed since it started, for the Changes tab. Returns `{available, reason, base_commit_short, files: [{path, added, deleted, binary, committed}], truncated}`. The baseline is the commit recorded when the session started (see [Live sessions and prompts](Live-Sessions-And-Prompts.md#changes-baseline)). The list compares the work tree with it, so committed, staged and unstaged edits all count, and `committed` is true for a file that differs between the baseline and `HEAD`. Untracked files are included, with their lines counted as added. `added` and `deleted` are `null` for a binary file. Line-ending differences (CRLF against LF) are ignored, so a file that differs only in them is not listed.

`reason` is `null` when `available` is true. When it is false, the answer is still 200 and `reason` is one of `folder_missing`, `not_a_repository`, `no_baseline` (a session started before the baseline was recorded) or `git_failed` (git failed or took longer than 5 seconds). An unknown session id is 404. An ended session whose folder still exists is answered like a running one.

The caps are in `api/app/infra/git_changes.py`: a 5 second git timeout (`GIT_CHANGES_TIMEOUT_SECONDS`), 200 files (`MAX_CHANGED_FILES`) and `truncated: true` when the list was cut. There is no server cache, so each request runs git.

The list's counts can differ from the `changes` badge of `GET /api/terminals`. The badge comes from `git diff HEAD --shortstat`, which leaves untracked files out and compares with `HEAD`, while this list compares with the baseline and includes untracked files.

#### `GET /api/terminals/{id}/changes/diff?path=`

One changed file's diff. Returns `{available, reason, path, binary, hunks, truncated}`. `hunks` is a list of hunks, each a list of lines `{kind, old_no, new_no, text}`, where `kind` is `context`, `added` or `removed`; `old_no` is `null` on an added line and `new_no` is `null` on a removed one. It has three lines of context (`git diff -U3`). `reason` is as for the list. A binary file, or a symlink (reported as binary and never opened), gives `binary: true` and no hunks. The diff stops at 2000 lines (`MAX_DIFF_LINES`) or 256 KB (`MAX_DIFF_BYTES`) and then has `truncated: true`.

`path` must equal an entry of the session's current changed list, else the route is 404, so a path with `..` parts, an absolute path or any other unlisted path never reaches git. An unknown session is 404 too.

Git runs on both routes as an argument list with `fsmonitor` off, external diff and text conversion off, attributes read from the empty tree and literal pathspecs, so a repository's own settings cannot run a program or change the output. Logs hold the folder's last name only, never file names, contents or diffs. The client side is `useTerminalChanges` and `useTerminalFileDiff` in `web/src/api/queries.ts`; an unavailable answer comes back as data and only the 404 is thrown.

#### `GET /api/terminals/{id}/tasks/{task_id}/output`

The output of one background task of a portal session, as `{text, truncated, source}`. The route asks the host through the `task_output` control op. The host looks the task up in its own list and reads only that task's `output_file`, a path that came from the SDK and never from the browser, so the route cannot read an arbitrary file. `source` is `file` when the newest part of that file gave non-empty text (at most `TASK_OUTPUT_MAX_BYTES`, 200 KB; `truncated` says the start was cut), else `progress`: the task's progress lines, at most `TASK_PROGRESS_MAX_LINES` (200) per task, joined by newlines. 404 for an unknown session or a task the session does not list. The log line holds ids, source and size, never the text. Same access rules as every terminal route.

What is confirmed and what is not about the file comes from a read of the SDK source and the bundled CLI, with no real session run. Confirmed: for a background shell command the file exists while it runs and holds what it has printed so far. The path arrives only on the task's final notification, so a running task's `output_file` is usually empty and the host answers from progress lines. Unconfirmed: whether the path is set for every task kind, whether the file survives the session's end, and whether a subagent's JSON-lines file reads usefully as text. An empty path, a missing file and an unreadable file are treated alike and fall back to progress lines.

#### `WS /api/terminals/{id}/ws?ticket=`

Redeems the ticket, checks `Origin` against `Host`, then relays text frames to the session host unchanged, except one: a `set_mode` to `bypassPermissions` from a viewer that is not on the PC gets `{type: "error", message}` and never reaches the host. The frames are JSON. Out: `{type: "event" | "status" | "tasks" | "cleared" | "closed" | "error" | "exit" | "heartbeat" | "sent", ...}`; `status` and `exit` carry `ended_by` and `crash_tool` as above, and `exit` also has `code` and `ended_at`. `tasks` is `{tasks: [...], omitted: N}`, the whole list of the session's background tasks, sent right after `status` when a viewer connects and again on every change. Each item is `{id, name, description, state, end_status, started_at, ended_at, last_tool, summary, output_file, unfinished}`; `state` is `running`, `waiting`, `done` or `failed`, and the times are the host's clock in seconds. The frame is additive, so `HOST_PROTOCOL` stays 2. See [Background tasks on a session](Live-Sessions-And-Prompts.md#background-tasks-on-a-session). `heartbeat` is `{type: "heartbeat"}`; see [Heartbeat frame](Live-Sessions-And-Prompts.md#heartbeat-frame). In: `{type: "send", text, id?}` (text at most 100 KB; the optional `id` is 1 to 64 letters, digits, `-` or `_`, else the frame is refused) and `{type: "set_mode", mode}` (`default`, `acceptEdits`, `plan`, or `bypassPermissions` from the PC only) and `{type: "end_task", task_id}`. The host checks the task is running or waiting, calls the SDK's `stop_task` and returns; it does not mark the task ended. The list changes only when the SDK reports `killed` or `stopped`, and a new `tasks` frame follows. An unknown or ended task, or an SDK refusal, comes back as an `error` frame. There is no `interrupt` frame: ending the session (`DELETE /api/terminals/{id}`) is the only way to stop Claude, and the host refuses an `interrupt` like any frame outside its schema. A `send` that carries an `id` is acknowledged: once `session.send` has succeeded the host answers its sender alone (other viewers get nothing) with `{type: "sent", id}`. A failed `send` with an `id` gets the `error` frame with that `id` added, so the page knows which message failed. The host remembers the last 50 accepted ids (`RECENT_MESSAGE_IDS`); a repeated id is acknowledged again without sending the text to the SDK a second time, so a retry after a dropped link never duplicates a message. A `send` with no `id` works as before and gets no `sent` frame. The relay passes `sent` and the `id`s through unchanged. The host checks every inbound frame against its schema. The route sends `{type: "closed", reason}` before closing a viewer on revoke or when Remote mode turns off. How access is decided is in [Security](Security.md#the-terminal-websocket).

### Settings

Every settings route is local requests only: 403 otherwise, token or not. The desktop widget reads settings over loopback.

#### `GET /api/settings`

Returns `{worktree_folders: [{path, built_in}], scratch_folders: [{path, built_in}], widget: {max_projects, afk_minutes, break_minutes}, remote: {duration_hours}, terminals: {max_sessions}, session_status: {quiet_minutes}, checkpoints: {interval_hours}}`.

- `worktree_folders` lists `.claude/worktrees` first (`built_in: true`), then the user's folders. <!-- docs-check: ignore -->
- `scratch_folders` lists the user's scratch folders, each with `built_in: false` so it can be removed. It holds `.scratch` until the list is first saved, and an empty saved list stays empty.
- `max_projects` is how many projects the desktop widget's Ledger-button tooltip lists. It is 5 until set.
- `afk_minutes` is how many minutes the widget's AFK switch stays on. It is 30 until set.
- `break_minutes` is how many minutes of work pass before the widget's break window opens. It is 60 until set.
- `duration_hours` is how many hours Remote mode stays on once it is ready. It is 8 until set. A new number applies the next time Remote mode is turned on, never to a session already running.
- `max_sessions` is how many portal sessions may run at once. It is 4 until set. A new number applies to the next start or resume and ends nothing already running.
- `quiet_minutes` is how many minutes of transcript silence pass before a working session shows the Quiet warning. It is 30 until set and applies at the next live refresh.
- `interval_hours` is how many hours pass between the Ledger's checkpoint summaries, 1 or 2. It is 1 until set and applies at the next timer check.

#### `PUT /api/settings`

Body is `{worktree_folders?: [...], scratch_folders?: [...], widget?: {max_projects?: n, afk_minutes?: n, break_minutes?: n}, remote?: {duration_hours?: n}, terminals?: {max_sessions?: n}, session_status?: {quiet_minutes?: n}, checkpoints?: {interval_hours?: n}}`. A part left out stays as it was. Local requests only.

Everything is validated before anything is saved, so one bad value saves nothing. Each folder is normalised (`normalize_folder` in `api/app/core/worktrees.py`). These are a 422 whose `detail` says why:

- an absolute path
- a `.` or `..` part
- a blank entry
- a duplicate, including the built-in one
- a folder that is in both lists, checked against the other list as sent in the same request, else as saved (the built-in `.claude/worktrees` counts as a worktree folder) <!-- docs-check: ignore -->

Each number has its own range check:

- `max_projects` must be a whole number from 1 to 10 (`validate_max_projects` in `api/app/core/widget_settings.py`), else a 422 likewise.
- `afk_minutes` must be a whole number from 1 to 240 (`validate_afk_minutes`), else a 422.
- `break_minutes` must be a whole number from 1 to 240 (`validate_break_minutes`), else a 422.
- `duration_hours` must be a whole number from 1 to 24 (`validate_remote_hours` in `api/app/core/remote_settings.py`), else a 422.
- `max_sessions` must be a whole number from 1 to 10 (`validate_terminal_max_sessions` in `api/app/core/terminal_settings.py`), else a 422.
- `quiet_minutes` must be a whole number from 1 to 240 (`validate_quiet_minutes` in `api/app/core/session_status_settings.py`), else a 422.
- `interval_hours` must be 1 or 2 (`validate_checkpoint_hours` in `api/app/core/checkpoint_settings.py`), else a 422.

When the settings file exists but cannot be read, nothing is saved and the route returns a 500 whose `detail` names the file, so the user can fix or delete it. Saving either folder list runs `history.correct_placement_rows()` and then `refresh()` once, under the refresh lock, even when both lists are sent. Saving any of the numbers does neither. It returns the same shape as `GET`, so the next read already reflects it.

### MCP

#### `/api/mcp`

The Model Context Protocol endpoint, for MCP clients such as Claude Code. It takes JSON `POST`s only in practice (the SDK runs stateless, with JSON responses and no redirects). It serves six read-only tools: `list_projects`, `list_sessions`, `get_session`, `read_messages`, `get_overview` and `list_live_sessions`. The code is `api/app/mcp/`.

Who may call it is decided by the middleware, not the routes. A local request needs no key. Another device needs Remote mode on and an MCP key as the bearer value, and any request with an `Origin` header or a non-JSON `POST` body is a 403. See [Security](Security.md#the-mcp-endpoint). The tools themselves are on the [MCP server](MCP-Server.md) page.

#### `/api/mcp-keys`

Every route here is local requests only: 403 otherwise, whatever the token, device credential or key. They are ordinary routes, so they keep the `X-Requested-With` check. The key value is never stored, only its hash.

- `GET /api/mcp-keys` returns `{keys: [{id, name, created_at, last_used}]}`, oldest first. `last_used` is `null` until the key is used.
- `POST /api/mcp-keys` takes `{name}` (1 to 64 characters, unique ignoring case) and returns the entry plus `key`, the value. It is shown this once and exists nowhere else afterwards. 422 for a bad or taken name.
- `DELETE /api/mcp-keys/{key_id}` revokes the key at once and returns `{revoked}`. 404 for an unknown id.

### Widget workouts

#### `POST /api/widget/workouts/open`

No body. Local requests only: 403 otherwise, token or not. It creates `widget/workouts/mine` under the repo root if missing. It opens that folder in the file manager (`api/app/infra/folder_opener.py`; tests pass a fake opener). It returns `{path}`.

If the folder cannot be created or opened it is a 500 whose `detail` holds the path, so the page can show it. The route takes no path, so it can open only that one folder. The widget builds the same relative path itself. <!-- docs-check: ignore -->

### Overview

#### `GET /api/overview?range=&project=&group_by=`

422 for an unknown range label or `group_by`. `group_by` is `project` (default), `branch`, or `worktree`. `worktree` groups by `wt <name>` for a worktree session, and by the branch otherwise.

`project` is a path from `/api/projects`. It scopes the result to that project's transcripts. It is 404 unless it exactly matches a known project. Its folder is derived server-side via `paths.sanitize_project_path`.

Otherwise it returns `overview_stats.overview()`'s payload. The donut and bar rows are `groups`, each keyed `group`, plus `group_order`.

Every response, empty or not, also carries `available_ranges`. `available_ranges` is the `TIME_RANGES` labels with at least one session in scope (the project's, when scoped). The Projects panel uses it to disable empty range buttons.

## Startup banner

`api/app/infra/banner.py` is what the server prints at startup. It always prints a reminder that the frontend is a separate process and how to start it (`cd web && npm run preview`). It also prints the frontend's local URL. The backend has no LAN-facing state to report any more, so those are the only network lines. It then prints the copy's local MCP address (`http://localhost:<backend port>/api/mcp`) and a ready-to-run `claude mcp add --transport http <name> <address>` command, where the name is `ledger` for the stable copy and `ledger-dev` for a dev copy. The command never carries an MCP key (`build_banner(frontend_port, backend_port, stable)`).

### Helpers no longer used at startup

`discover_ipv4()` finds the outbound interface with a UDP-connect trick, plus hostname resolution. `usable_ipv4` filters out loopback, link-local and unspecified addresses. It now feeds the sign-in address (see [Gateway](../Services/Gateway.md)).

`render_qr()` makes an ASCII QR via `qrcode`. It returns `None` if the package or the terminal's encoding cannot render it.

Both are still here and still exercised by `test_banner.py`. Neither is called from the backend's own startup path any more. `render_qr_svg()` is the same code as an SVG, for `GET /api/remote-mode/qr`.
