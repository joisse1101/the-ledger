# Backend: API routes

This page lists every `/api/*` route the backend serves, and explains the app, its command line and the rules shared by all routes. Read it to learn what a route takes and returns, and which routes only a local request may use.

A local request is one made from the machine running the app. The exact test is in [Security](Security.md).

## The app

### Entry points

`api/app/main.py` is the ASGI app: the middleware, `lifespan`, and one router per file in `api/app/routers/`. `api/app/cli.py` is the command line. Run it as a module from `api/` (`python -m app`), so that `app` is importable.

### Command line

The form is `python -m app [--host] [--port] [--frontend-port] [--reload]`. The environment variables are `LEDGER_HOST`, `LEDGER_PORT` and `LEDGER_FRONTEND_PORT`. The default host is `127.0.0.1` and the default port is `8501`.

It always binds loopback only now. `--frontend-port` only controls the printed frontend link.

`--lan` is still recognized by the parser. `--lan` exits with an error that points at the gateway (`gateway/`) instead of binding `0.0.0.0`. The gateway container is the only thing that ever grants LAN access. See [Setup and run](../Setup-And-Run.md).

### Reload (dev only)

`--reload` has no environment variable. It restarts the process on any saved change under `api/`. It hands uvicorn the import string `"app.main:app"` instead of the already-built `app` object. Only the string form lets uvicorn re-import the module fresh per restart.

That is also why `lifespan` builds Remote mode's lifecycle when `main()` has not. The reload subprocess re-imports the module without ever calling `main()`.

### What a route handler does

A route handler only parses the request. It calls a function in `api/app/services/`. It shapes the response with `api/app/schemas/`.

The services raise the domain errors in `api/app/services/errors.py`. `api/app/routers/errors.py` turns them into 403, 404, 409, 422, 500, 503 or 507.

### Startup and refresh (`lifespan`)

`lifespan` calls `snapshot.startup()` in a worker thread on start. It runs a 10-minute `refresh_loop()` for as long as the process is up. Both go through a process-wide `refresh.lock` (`api/app/refresh.py`). `POST /api/refresh` shares that lock. So a scan, which can take seconds on a big history, is never triggered twice at once.

### What it serves

A dev copy serves `/api/*` only: no HTML, no static assets. The frontend is a separate process (`vite dev` or `vite preview`). See [Frontend API layer](../frontend/Api-Layer.md).

The installed (stable) copy also serves the built page. `create_app()` in `api/app/main.py` builds the app. When the role is stable and `web/dist/index.html` exists, it mounts `BuiltPage` at `/` after every router. A request for a built file gets that file, and any other GET or HEAD gets `index.html`, so a client-side route such as `/sessions/abc` reloads correctly. `/api` and everything under it never falls through to the page: an unknown API path is a 404. A stable copy without a build, and every dev copy, serves no page. The role comes from `api/app/core/instance.py`. `create_app` takes `stable` and `dist_dir` so tests can use a fake `dist` folder.

## Middleware

`GZipMiddleware` and `SecurityMiddleware` wrap every route. `SecurityMiddleware` is added first, so it is outermost: nothing else runs for a refused request.

There is no `CORSMiddleware` at all. The frontend only ever calls relative `/api/...` paths. Those go through `vite dev`'s proxy, `vite preview`'s proxy, or the gateway's proxy. So no browser page is ever served from a different origin than the one it calls. The backend never receives a legitimate cross-origin request to allow. `test_main.py` asserts no `CORSMiddleware` is registered.

## Routes

### Meta and Remote mode

#### `GET /api/meta`

Returns `{refreshed_at, is_local, remote_mode: {enabled, expires_at, state, step, reason}, relay_hook_seen}`. `state` is `off`, `starting`, `ready` or `failed`.

`relay_hook_seen` is true once any prompt has been registered since the backend started. Auto-approve controls wait for `relay_hook_seen`.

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

- `status`: the typed session status, one of `working`, `working-in-background`, `needs-you`, `your-turn`, `handed-over`, `ended`. It is never the registry's raw word, and it is optional: a registry word the Ledger does not list gives no status (null). See [Live sessions and prompts](Live-Sessions-And-Prompts.md#session-status).
- `status_label`: the status as words, such as "Needs decision: Bash" or "Asking a question"; the raw text when there is no status.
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
- `last_auto_approved: {tool_name, at} | null`.

The `auto_approve` and `last_auto_approved` fields are visible to every client.

#### `POST /api/sessions/{id}/auto-approve`

Body is `{enabled}`. Only the PC may switch it: a request that is not local gets 403, token or not. 404 unless the session is live. Returns `{auto_approve}`.

Turning it on also approves the session's already-pending plain prompts. See [Live sessions and prompts](Live-Sessions-And-Prompts.md).

#### `GET /api/sessions/{id}/pending-decision`

Returns `{pending_decision}`. It follows the same visibility rule as `/api/live`. The Live control view polls it.

#### `POST /api/sessions/{id}/decisions`

Relay hook only: local requests only, 403 otherwise. Body is `{tool_name, tool_input}`. It registers the prompt and holds the request open until the prompt is answered, cleared or times out.

It then returns `{decision: "allow" | "deny" | "answer" | null, ...}`. `null` means "no answer", and the hook then prints nothing.

#### `POST /api/sessions/{id}/decisions/{prompt_id}/answer`

It is the dashboard's answer. The body is one of:

- `{decision: "allow"}`
- `{decision: "deny", reason?}`
- `{decision: "answer", answers: {"<question>": string | string[]}}`

It fails in three ways:

- 403 for a non-local request unless Remote mode is on.
- 409 if the prompt is gone (answered or cleared elsewhere).
- 422 if the shape does not fit the prompt kind. For 422: answers must cover exactly the questions asked, and lists are only for multi-select.

#### `POST /api/sessions/{id}/open-repo`

It opens the session's `cwd` in VS Code on the host. The `cwd` comes from the live registry, never a request parameter. 404 unless the session is live. Token-gated like any other non-GET. It has no Remote-mode or locality requirement.

### Transcripts and sessions

#### `GET /api/transcripts`

Parameters are `q`, `project[]`, `version[]`, `branch[]`, `worktree[]`, `range`, `months[]`, `status`, `flagged_only`, `sort`, `dir`, `limit` and `offset`. `range`, `months[]`, `status` and `flagged_only` mean the same as on `GET /api/timeline` (a window on `updated_at`, `all`/`ongoing`/`handed-over`/`ended`, a flagged message or an open flagged issue); `completed` is still accepted and read as `ended`, and any other value is 422; without them nothing is narrowed. Each item also carries `status`, `status_label` and `quiet_minutes`, worked out by `timeline.session_status` (the Timeline card's rule, `resolve_status`): not live is `ended`, a session with a handover is `handed-over`, and `status` is null when the live registry word is not listed. The response also carries `status_counts`, the number of matching sessions behind each Status option (`all`, `ongoing`, `handed-over`, `ended`), counted over every filter except `status`. The status and flag lookups run for every candidate only when `status` or `flagged_only` is set; otherwise only for the page's rows. It returns paged items, `total`, and the filter `options`, via `transcript_query.py`. Each item's `live` flag comes from the same `LiveSnapshot`'s live-ID set. Each item also carries `parent_session_id`, `subagent_count` and `child_count`. It also carries `folder` and `folder_exists`, which the Copy resume command needs (see [Data layer](Data-Layer.md#the-started-in-folder)). The list leaves out every session whose parent is still in `ledger.db` or `history.db`, so `total` and paging count top-level sessions and orphans only. An orphan is a child whose parent is in neither store, for example a deleted one. It gets a top-level row with a null `parent_session_id`. The MCP `list_sessions` tool lists every session instead.

#### `GET /api/sessions/{id}`

Returns the recap plus `SessionDetail` JSON. The recap carries `first_prompt`, the CLI `version`, and `folder` and `folder_exists` as a list item does (empty and false for a session only the live registry knows). The body also carries `parent` (`session_id` and `title`, or null), `subagents` (a tree: each node has its own `children`), `children` (session summaries shaped like list items) and `total_with_children`. That total is the session's own cost plus its child sessions' costs at every depth. Subagents are not added, because a session's own cost already includes them. `SessionDetail` holds turns, compactions, attribution, and `breakdown`. `breakdown` is `snapshots` of estimated startup categories, plus per-response `turns` of growth by tool and a remainder. `breakdown` can be `null`. Otherwise it returns `readable: false`.

The body also carries what the card header needs: `status`, `status_label` and `quiet_minutes` (as a list row has them), `flag_count`, and, with a handover issue, `handover_trace` (`written_at`, `resumed_in`, `resumed_at`).

`id` is validated against `^[A-Za-z0-9-]{1,64}$` at the route. `cwd` is resolved server-side from the live registry or the transcripts snapshot. `cwd` is never a request parameter.

#### `GET /api/sessions/{id}/helpers`

Returns `subagents` (the tree) and `children` (session summaries) of a recorded session, from SQLite only, so expanding a row never re-parses a transcript. `id` is validated like the detail route's, so a malformed one is 422. 404 when no transcript row exists for it.

#### `DELETE /api/sessions/{id}`

Local requests only: 403 otherwise. A valid token does not authorize a delete.

409 if `live.is_live_now(id)`. That is a fresh registry read, not the snapshot that is up to 1 second old. So a session that just started cannot be deleted on stale data.

404 if unknown. Otherwise it calls `claude_transcripts.delete_transcript` under the refresh lock. That removes the transcript file, the session's `<session id>/` folder (subagent transcripts and tool results) and its transcript and subagent rows in both stores. Child sessions are kept: their link now names a missing session, so they list as top-level orphans. It then calls `session_log_store.purge_session`, which deletes the session's rows in the log tables (checkpoints, handovers, the last handover failure, issue links and pending portal starts). The flagged issues stay, only unlinked, and so do the message flags with their saved text (evidence outlives its session). See [History store](History-Store.md#the-session-log).

### Timeline and session log

The code is `api/app/routers/session_log.py`, `api/app/services/session_log_service.py` and `api/app/domain/timeline.py`. The tables are in [History store](History-Store.md#the-session-log). Reads follow the usual access rules. Every write below needs a local request, like the delete routes: any other caller gets 403, even with a token.

#### `GET /api/timeline`

Returns `{cards, counts, range, months}`, one card per session whose last update is in the window, newest first. Query parameters:

- `range`: `day`, `week` (the default) or `month`, counted back from now.
- `months`: repeatable `YYYY-MM` (UTC). It replaces `range`.
- `project`: repeatable, matches a session's project name.
- `status`: `all` (the default), `ongoing` (working, working-in-background, needs-you and your-turn), `handed-over` or `ended`. `completed` is the old name of `ended` and is still accepted. A session with no status matches only `all`.
- `flagged_only`: keep only sessions with a flag: a flagged message, or an open flagged issue that no flag created.

A bad value is 422. A card has `session_id`, `title`, `project`, `git_branch`, `worktree`, `folder`, `folder_exists`, `started_at`, `updated_at`, `why` (the first prompt, cut at 400 characters), `status`, `status_label`, `quiet_minutes`, `latest_checkpoint` (`id`, `created_at`, `summary`, `state`, `source`, plus `error` when `state` is `failed`, or null), `checkpoint_count`, `flag_count` (flagged messages, plus linked issues not closed that no message flag created, so one problem counts once) and `handover` (`created_at`, `pointer`, or null) and `handover_failure` (`created_at`, `error`, or null: the last failed attempt, while the session is still `your-turn` and unchanged since). A session in the live registry takes its typed status from it (null for an unlisted word), and a session with a handover is `handed-over` unless a turn is running or a question waits; any other session is `ended`. `counts` has one entry per status (the six statuses) and `status_counts` one per Status option (`all`, `ongoing`, `handed-over`, `ended`), both over the cards that pass every filter except `status`.

#### Progress report

`GET /api/progress-report` is built by `progress_report_service.get_report` from the Timeline cards, so it covers the same sessions as `GET /api/timeline` for the same filters (`range`, `months`, `project`, `status`, `flagged_only`). Extra parameters: `include_ongoing` (default false) adds a Still going list per project, and `group_by` is `project` (the default: one section per project, A to Z) or `time` (one "All projects" section). `status` is optional (`all`, `ongoing`, `handed-over`, `ended`; `completed` is read as `ended`). A bad value is 422.

It returns `{range_label, markdown, projects, completed_count, ongoing_count, status_counts}` (each finished item also carries `status` and, for a handed over session, `handover_issue`), where `status_counts` is the Timeline's count per Status option. Each project has `name`, `completed` (newest first: `session_id`, `title`, `why`, `project`, `git_branch`, `completed_at`, `when`, `status`, `outcome`, `outcome_text`) and `ongoing` (`session_id`, `title`, `status`, `status_label`, `quiet_minutes`, `note`, ...). A task is completed when its session is Ended or Handed over; every other status is ongoing. `markdown` is the one text of the report, written by `api/app/domain/progress_report.py`; the dashboard's Copy as text and the MCP tool `get_progress_report` both hand out exactly this string. Times in it follow the server's local time zone.

The route adds two keys that `get_report` and the MCP tool do not carry: `missing_notes` (`{count, session_ids}`: the finished sessions in range without a summary) and `run` (the Summarise missing notes batch, or null). Neither reaches `markdown`, and building them calls no Claude.

`POST /api/progress-report/summarise-missing/estimate` takes the range filters (`range`, `months`, `project`, `flagged_only`) and optional `session_ids` and returns one combined estimate: `{model, input_tokens, reply_cap_tokens, sessions, total_missing, nothing_new}`, for at most the 10 newest sessions. `POST /api/progress-report/summarise-missing` takes the same body plus `confirmed: true`, answers 202 with `{run}` and works on a thread. It is 409 "Already running." for a batch in flight and 409 "Every finished session already has a summary." when none is missing. `GET /api/progress-report/summarise-missing` returns `{run}` for polling (`run` has `state`, `progress: {done, total, failed}`, `error`, `finished_at`; null before the first). All three are local requests only.

`outcome` is the pull request of the session's branch: `{kind: "pull-request", number, state, url}` with `state` `merged`, `open` or `closed`, or null. `outcome_service` runs `gh pr list --head <branch> --state all` in the session's own folder (taken from its transcript, never from the request) through `RepoCli.pr_for_branch`. A merged pull request wins over an open one, an open one over a closed one. A session without a branch, or on `main`, `master` or `HEAD`, has none. Answers are cached for 5 minutes (1 minute when there was none or `gh` failed), a report looks up at most 30 branches, and a failure of `gh` leaves the outcome null; it never fails the report.

`GET /api/sessions/{id}/outcome` returns `{outcome}` for one session with the same lookup, for the Result row of an Ended Timeline card. An unknown session is 404.

#### Checkpoints and handovers

- `GET /api/sessions/{id}/checkpoints` returns `{checkpoints}`, newest first.
- `POST /api/sessions/{id}/checkpoints` takes `{summary, source, state, through_line, error}` and returns the row. An `ok` checkpoint needs a summary. An unknown session is 404.
- `POST /api/sessions/{id}/checkpoints/estimate` and `POST /api/sessions/{id}/handover/estimate` return `{model, input_tokens, reply_cap_tokens, nothing_new}` without calling Claude (local requests only). They are 404 for an unknown session, 409 with the reason for a status that turns the actions off, and 500 `{error: "estimate_failed", message}` when the transcript cannot be read.
- `POST /api/sessions/{id}/checkpoints/summarise` writes the session's summary (local requests only). The body must be `{confirmed: true}`, else 422 and nothing runs. It answers 202 with `{run}` and works on a thread; the result is on the card's `claude.run`. Errors: 404, 409 with the status reason, 409 "Already running.". A session with no new text fails the run with "Nothing new to summarise".
- `GET /api/sessions/{id}/handover` returns the latest handover (or, with `?file=<name>`, the one saved under that file name, which a Handover evidence item reads), or 404, with `pointer`, `issue`, `issue_failed`, `resume_prompt` and `resume_prompt_reason`. The resume prompt is three lines (the folder path with the home written as `~`, the issue title and `(Ledger issue #N)`), never the handover text; it is null when no file was saved (reason "No handover file was saved") or the issue is resolved.
- `POST /api/sessions/{id}/handover/issue` (local requests only) creates the issue of the latest handover again after "The issue could not be created"; it is idempotent and makes no Claude call. 404 without a handover, 409 when it fails.
- `POST /api/sessions/{id}/handover` takes `{text, pointer}` and returns the row.
- `POST /api/sessions/{id}/handover/write` writes the handover (local requests only). The body must be `{confirmed: true}`. It answers 202 with `{run}`; when the run is done, `run.result` is `{handover, issue}`; `issue` is the resume issue `{id, title, status}` the handover made or joined (a second handover joins the issue its session already belongs to while it is unresolved), or `{error}` when only the issue failed (the handover is still saved). A failure saves no handover and leaves the reason on the card. Errors as for summarise; a Handed over session is allowed and replaces its latest handover, and an Ended one works.

The old `POST .../checkpoints/retry` and `POST .../handover/retry` routes are gone: they ran Claude at once with no estimate. A card has a `claude` field: `summarise` and `write_handover` (`enabled`, `reason`, plus `again` on the second) and `run` (`action` `summarise` or `handover`, `state`, `model`, `error`, `finished_at`, `result`, or null). See [Live sessions and prompts](Live-Sessions-And-Prompts.md#claude-on-request).

#### Flagged issues

- `GET /api/issues` returns `{issues}` newest first, filtered by `status` or `session_id`. An issue's status is one of `open`, `handed-over`, `resumed`, `written` or `closed`; `ensure_log_schema` (`api/app/repositories/db/connection.py`) runs a repeat-safe update that renames any old `started` row to `open` when the store opens, keeping its session links. `handed-over` and `resumed` are written only by the later handover-issue change. Each has `sessions` (id, role, linked time, plus the session's `title`, `status`, `status_label` and `project`), `found_in`, `evidence` and `evidence_count`. `evidence` lists the flags tagged to the issue, oldest added first; each message item is `{type: "message", flag_id, session_id, message_index, role, kind, message_at, excerpt, note, evidence_note, flagged_at, added_at, session_deleted}`. `session_deleted` is true when the session has no transcript and is not live; the item keeps its saved `excerpt`. Evidence is built in `session_log_service._evidence`, one source per query, so another kind joins the same list.
- `POST /api/issues` takes `{kind, title, description, repo, session_id, issue_url}`. `session_id` is linked as where it was found.
- `PATCH /api/issues/{id}` takes `{status, issue_url}`. Resolving or reopening records a `resolved` or `reopened` event.
- `POST /api/issues/{id}/reopen` (local) restores the status from before the resolve; 409 when the issue is not resolved.
- `GET /api/issues/{id}/trace` returns `{issue, current_session, events, evidence_count, markdown}`: where a handover issue went, with no handover text. `markdown` is the same UTC text the MCP tool `get_issue_trace` returns. A handover issue in `GET /api/issues` also carries `handover` (true), `trace` (`current_session`, `now_in`, `hint`, `events`) and `evidence` items of `type: "handover"`; any issue carries its resolve and reopen `events`.
- `POST /api/issues/{id}/sessions` (local) takes `{session_id, role}`. On a handover issue it records a `linked` event with `how` `hand` and makes it Resumed (404 "Session not found...", 409 "Already linked" or when resolved).
- `DELETE /api/issues/{id}/events/{event_id}` (local) removes a hand link only; 409 for any other event, 404 unknown.
- A resume is also noticed with no request: the live refresh calls `issue_trace_service.reconcile`, which records one `resumed` event (see [Live sessions and prompts](Live-Sessions-And-Prompts.md#handover-writer)). Reads never write.
- `POST /api/issues/{id}/sessions` takes `{session_id, role}` (`found` or `working`, default `working`).
- `POST /api/issues/draft` takes `{note, session_id, message_index}` (`message_index` optional: the message the note is about, which the prompt and body then name with its role, time and excerpt; 404 for a message that does not exist or is a tool call) and returns `{title, prompt, issue_body}`, made without a model from the note and the session's title, project, branch and first prompt (`api/app/domain/issue_draft.py`). It saves nothing. 422 for an empty note, 404 for an unknown session.
- `POST /api/issues/{id}/write` takes `{target_id, title, body}` and runs `gh issue create` in the repo target's folder (from `GET /api/repo-targets`). On success the issue becomes `written` with its `issue_url` and the target's label as `repo`. 409 when `gh` fails (missing, signed out) or the issue was written already; the issue is then unchanged.

`POST /api/issues`, `PATCH`, `draft`, `write` and the link route are local requests only: 403 for another device even with a valid token.

#### Messages and message flags

The code is `api/app/routers/message_flags.py`, `api/app/services/message_flag_service.py` and `api/app/repositories/message_flag_store.py`; the table is in [History store](History-Store.md#the-session-log).

- `GET /api/sessions/{id}/messages?offset&limit` returns `{messages, offset, next_offset, has_more}`, a page of the transcript's text and tool-result messages (tool calls are left out). `offset` and `limit` (default 100, at most 200) count every message with tool activity included, so a message's `index` is the same in any page and `next_offset` is where the next page starts. Each message has `index`, `entry_uuid`, `block_position`, `role`, `kind`, `time`, `text`, `truncated` and `flag` (`{id, issue_id, issue_title, note, evidence_note, ...}` or null). 404 when the transcript is gone or the session unknown. It follows the usual access rules (see [Security](Security.md#message-text-and-flag-writes)).
- `POST /api/sessions/{id}/message-flags` takes `{index, ending, note, target_id, title, body}` and answers 201 with `{flag, issue}`. `ending` is `bookmark`, `prompt` (both save only the flag, `issue` is null) or `issue`, which runs `gh issue create` in the repo target's folder first and then saves the issue (`written`), its `found` link and the flag in one transaction. The server reads the message itself and keeps a 400-character excerpt; a body with an `excerpt` is 422. 404 for an unknown message, 422 for a tool call or a blank title, 409 when the message is already flagged or `gh` fails (nothing is saved, so the same request can be sent again). A body with a `tag` is 422: a message flag has no tag, its next step is the `ending`.
- `DELETE /api/message-flags/{id}` removes a flag and takes it out of its issue's evidence; the issue stays. 404 if unknown.
- `PUT /api/message-flags/{id}/issue` takes `{issue_id, evidence_note}` and tags the flag to an existing issue, a closed one too, or moves it to another; `evidence_note` starts as the flag's note when left out. 404 for an unknown flag or issue. `DELETE /api/message-flags/{id}/issue` untags it and keeps the flag.

Every write here is a local request: 403 for another device even with a valid token.

#### Checkpoint flags

The code is `api/app/routers/checkpoint_flags.py`, `api/app/services/checkpoint_flag_service.py` and `api/app/repositories/checkpoint_flag_store.py`; the table is in [History store](History-Store.md#the-session-log). A checkpoint flag marks one row of a session's checkpoint history: a checkpoint, a note the session wrote itself (a checkpoint with source `session`) or the Started row. `GET /api/sessions/{id}/checkpoints` is unchanged.

- `GET /api/sessions/{id}/checkpoint-flags` returns `{flags}`, each `{id, session_id, checkpoint_id, row_kind, row_at, excerpt, note, evidence_note, flagged_at, issue_id, issue_title, issue_status}`. The three issue fields are the Issue chip's data and are null when the flag has no issue. It follows the usual access rules and answers an empty list for a session with no flags, deleted or not.
- `POST /api/sessions/{id}/checkpoint-flags` takes `{checkpoint_id | started: true, note}` and answers 201 with `{flag}`. The server reads the row itself and keeps a 280-character excerpt (a checkpoint's summary, or the transcript's first prompt for the Started row); a body with an `excerpt` is 422. 422 when the note is over 140 characters, when both or neither row is named, or when the checkpoint has no summary (a failed one). 404 for an unknown checkpoint (or one of another session) or an unknown session. 409 when the row is already flagged.
- `PATCH /api/checkpoint-flags/{id}` takes `{note}` (at most 140 characters, else 422) and edits the note. 404 if unknown.
- `DELETE /api/checkpoint-flags/{id}` removes the flag and, with it, its evidence in the issue; the issue stays. 404 if unknown.
- `PUT /api/checkpoint-flags/{id}/issue` takes `{issue_id, evidence_note}` and tags the flag to an existing issue, a closed one too, or moves it to another; `evidence_note` starts as the flag's note when left out. 404 for an unknown flag or issue. `DELETE /api/checkpoint-flags/{id}/issue` untags it and keeps the flag.
- `POST /api/checkpoint-flags/{id}/raise-issue` takes `{title}` (required, else 422) and answers 201 with `{flag, issue}`: it saves an `open` issue with no repo and no URL, its `found` session link and the tag on the flag in one transaction, and never calls `gh`. The flag is the issue's first evidence.

Every write here is a local request: 403 for another device even with a valid token. `GET /api/issues` lists a checkpoint flag in `evidence` as `{type: "checkpoint", flag_id, session_id, checkpoint_id, row_kind, row_at, excerpt, note, evidence_note, flagged_at, added_at, session_title, session_deleted}`, mixed with the message items and oldest added first, and counts it in `evidence_count`. A checkpoint flag counts once in `flag_count` while it exists, like a message flag; an issue raised from a flag is not counted again.

#### Notes

The code is `api/app/routers/notes.py`, `api/app/services/note_service.py` and `api/app/repositories/note_store.py`; the table is in [History store](History-Store.md#the-session-log). A note is text the user wrote by hand, of type Log, Issue or Thought. The Ledger never summarises or changes it.

- `POST /api/notes` takes `{text, kind, session_id, issue_id, repo, next_action, remind_on}` and answers 201 with `{note}`. Only `text` is required and `kind` defaults to `thought`. `remind_on` is a day, `YYYY-MM-DD`, stored as `remind_at` at 08:00 local time of that day, converted to UTC. 422 for blank text, a bad day, or a day before today (today is allowed). 404 for an unknown session (a live or a stored one passes) or issue. A `kind` of `issue` needs a `repo` (the label from `GET /api/repo-targets`) and no `issue_id`, else 422; it saves an `open` issue with that repo, no URL and no session link unless a `session_id` was given, in the same transaction, and sets the note's `issue_id` to it. It never calls `gh`.
- `PATCH /api/notes/{id}` edits a saved note (Add details) and answers `{note}`. It takes any of `text`, `session_id`, `issue_id`, `next_action` and `remind_on`; only the fields sent change and `null` clears a session, an issue or the reminder. The rules are those of `POST`: 422 for blank text or a past day, 404 for an unknown note, session or issue. The type never changes, and 422 if an Issue note is given an `issue_id`.
- `DELETE /api/notes/{id}` is Undo: it removes the note, and an Issue note's issue too when nothing else refers to it. 404 if unknown.
- `GET /api/notes?session_id&issue_id` returns `{notes}`, oldest first, of that session and/or tagged to that issue (every note when neither is given). It feeds a session's checkpoint history.
- `GET /api/notes/due` returns `{notes}` whose `remind_at` has passed and that are not Done, earliest first.
- `POST /api/notes/{id}/done` sets `done_at`; the note never returns to the due list. `POST /api/notes/{id}/snooze` takes `{until: "hour" | "tomorrow"}` and moves `remind_at` to one hour from now or to 08:00 local tomorrow (422 for another value, 409 for a note already Done). 404 if the note is unknown.

Every write here is a local request: 403 for another device even with a valid token. `GET /api/issues` adds `notes` to each issue (the notes tagged to it, oldest first, the Issue note that made it included), `added_by_user` (true when an Issue note made it) and `next_action` (that note's, else empty).

### Projects

#### `GET /api/repo-targets`

Returns `{targets: [{id, label, kind, path, project_path}]}`, the repos Write an issue can file into: each listed project whose folder exists, then its worktrees. `kind` is `project` or `worktree`, and `project_path` is the repo the row belongs to. It takes no parameters, so the folders offered are the known projects', never a request's. The ids are what `POST /api/issues/{id}/write` accepts as `target_id`. The list is recomputed on every call, so a removed project drops out. The code is `api/app/routers/repo_targets.py`, `api/app/services/repo_target_service.py` and `api/app/domain/repo_targets.py`. Reads follow the usual access rules: a local request or the token.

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

### Settings

Every settings route is local requests only: 403 otherwise, token or not. The desktop widget reads settings over loopback.

#### `GET /api/settings`

Returns `{worktree_folders: [{path, built_in}], scratch_folders: [{path, built_in}], widget: {max_projects, afk_minutes, break_minutes}, remote: {duration_hours}, session_status: {quiet_minutes}}`.

- `worktree_folders` lists `.claude/worktrees` first (`built_in: true`), then the user's folders. <!-- docs-check: ignore -->
- `scratch_folders` lists the user's scratch folders, each with `built_in: false` so it can be removed. It holds `.scratch` until the list is first saved, and an empty saved list stays empty.
- `max_projects` is how many projects the desktop widget's Ledger-button tooltip lists. It is 5 until set.
- `afk_minutes` is how many minutes the widget's AFK switch stays on. It is 30 until set.
- `break_minutes` is how many minutes of work pass before the widget's break window opens. It is 60 until set.
- `duration_hours` is how many hours Remote mode stays on once it is ready. It is 8 until set. A new number applies the next time Remote mode is turned on, never to a session already running.
- `quiet_minutes` is how many minutes of transcript silence pass before a working session shows the Quiet warning. It is 30 until set and applies at the next live refresh.

#### `PUT /api/settings`

Body is `{worktree_folders?: [...], scratch_folders?: [...], widget?: {max_projects?: n, afk_minutes?: n, break_minutes?: n}, remote?: {duration_hours?: n}, session_status?: {quiet_minutes?: n}}`. A part left out stays as it was. Local requests only.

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
- `quiet_minutes` must be a whole number from 1 to 240 (`validate_quiet_minutes` in `api/app/core/session_status_settings.py`), else a 422.

An old `terminals`, `checkpoints` or `handover` part in the body, or a `terminal_max_sessions`, `checkpoint_interval_hours` or `handover_after_minutes` key already in the file, is ignored: the portal session limit and the timers no longer exist.

When the settings file exists but cannot be read, nothing is saved and the route returns a 500 whose `detail` names the file, so the user can fix or delete it. Saving either folder list runs `history.correct_placement_rows()` and then `refresh()` once, under the refresh lock, even when both lists are sent. Saving any of the numbers does neither. It returns the same shape as `GET`, so the next read already reflects it.

### MCP

#### `/api/mcp`

The Model Context Protocol endpoint, for MCP clients such as Claude Code. It takes JSON `POST`s only in practice (the SDK runs stateless, with JSON responses and no redirects). It serves six read-only tools: `list_projects`, `list_sessions`, `get_session`, `read_messages`, `get_overview` and `list_live_sessions`. The code is `api/app/mcp/`.

Who may call it is decided by the middleware, not the routes. A local request needs no key. Another device needs Remote mode on and an MCP key as the bearer value, and any request with an `Origin` header or a non-JSON `POST` body is a 403. See [Security](Security.md#the-mcp-endpoint). The tools themselves are on the [MCP server](MCP-Server.md) page.

#### `/api/mcp-keys`

Every route here is local requests only: 403 otherwise, whatever the token or key. They are ordinary routes, so they keep the `X-Requested-With` check. The key value is never stored, only its hash.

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

`discover_ipv4()` finds the outbound interface with a UDP-connect trick, plus hostname resolution. `usable_ipv4` filters out loopback, link-local and unspecified addresses. It now feeds the sign-in address (see [Gateway](../services/Gateway.md)).

`render_qr()` makes an ASCII QR via `qrcode`. It returns `None` if the package or the terminal's encoding cannot render it.

Both are still here and still exercised by `test_banner.py`. Neither is called from the backend's own startup path any more. `render_qr_svg()` is the same code as an SVG, for `GET /api/remote-mode/qr`.
