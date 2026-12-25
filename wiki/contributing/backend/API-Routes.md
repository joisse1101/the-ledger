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

`lifespan` also runs the follow-ups' `pickup_loop()` and cancels both loops at shutdown (see [Live sessions and prompts](Live-Sessions-And-Prompts.md#handover-writer)).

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

#### The `follow_up` links

The sessions list, the Timeline cards, the session card and the progress report items carry one field that says where a session's work went:

```
follow_up: {
  waiting:      {id, title} or null
  continued_in: {id, session_id, title, deleted} or null
  continues:    {id, session_id, title, deleted} or null
}
```

`id` is always the follow-up's number. `waiting` is the session's own handover while its follow-up is Waiting. `continued_in` is the other session that continued the session's latest handover. `continues` is the session whose handover this one continues, by its newest pickup or link of another session's handover. `waiting` and `continued_in` never hold together, but `continues` can stand beside either, as in a chain of sessions.

Only events that count decide the links: not undone, and after the last handover or reopen. So a reopen ends a link and undoing the reopen restores it. A session that continued its own handover gets neither line for it. `title` is the other session's title now, or the one its event kept when the session is deleted. The field is built by `session_links.session_links` (`api/app/services/session_links.py`) for a whole list at once, with a fixed number of queries, and reading it records nothing. The session's status has its own rule (the open flag of the latest handover) and does not depend on this field.

#### `GET /api/transcripts`

Parameters are `q`, `project[]`, `version[]`, `branch[]`, `worktree[]`, `range`, `months[]`, `status`, `flagged_only`, `first_project`, `search_names`, `sort`, `dir`, `limit` and `offset`. `q` finds by session id, last message and first prompt. `first_project` (a project name) puts that project's sessions before all others, each part in the asked order and over all pages, and narrows nothing. `search_names=true` lets `q` find by title and project too. The session picker sends both. `range`, `months[]`, `status` and `flagged_only` mean the same as on `GET /api/timeline` (a window on `updated_at`, `all`/`ongoing`/`handed-over`/`ended`, a session whose flag count is above 0); `completed` is still accepted and read as `ended`, and any other value is 422; without them nothing is narrowed. Each item also carries `status`, `status_label` and `quiet_minutes`, worked out by `timeline.session_status` (the Timeline card's rule, `resolve_status`): not live is `ended`, a session with an open handover (its follow-up is Waiting or missing) is `handed-over`, and `status` is null when the live registry word is not listed. The response also carries `status_counts`, the number of matching sessions behind each Status option (`all`, `ongoing`, `handed-over`, `ended`), counted over every filter except `status`. The status and flag lookups run for every candidate only when `status` or `flagged_only` is set; otherwise only for the page's rows. It returns paged items, `total`, and the filter `options`, via `transcript_query.py`. Each item's `live` flag comes from the same `LiveSnapshot`'s live-ID set. Each item also carries [`follow_up`](#the-follow_up-links) and `flag_count`, counted as on a Timeline card. Each item also carries `parent_session_id`, `subagent_count` and `child_count`. It also carries `folder` and `folder_exists`, which the Copy resume command needs (see [Data layer](Data-Layer.md#the-started-in-folder)). The list leaves out every session whose parent is still in `ledger.db` or `history.db`, so `total` and paging count top-level sessions and orphans only. An orphan is a child whose parent is in neither store, for example a deleted one. It gets a top-level row with a null `parent_session_id`. The MCP `list_sessions` tool lists every session instead.

#### `GET /api/sessions/{id}`

Returns the recap plus `SessionDetail` JSON. The recap carries `first_prompt`, the CLI `version`, and `folder` and `folder_exists` as a list item does (empty and false for a session only the live registry knows). The body also carries `parent` (`session_id` and `title`, or null), `subagents` (a tree: each node has its own `children`), `children` (session summaries shaped like list items) and `total_with_children`. That total is the session's own cost plus its child sessions' costs at every depth. Subagents are not added, because a session's own cost already includes them. `SessionDetail` holds turns, compactions, attribution, and `breakdown`. `breakdown` is `snapshots` of estimated startup categories, plus per-response `turns` of growth by tool and a remainder. `breakdown` can be `null`. Otherwise it returns `readable: false`.

The body also carries what the card header needs: `status`, `status_label` and `quiet_minutes` (as a list row has them), `flag_count`, and [`follow_up`](#the-follow_up-links).

`id` is validated against `^[A-Za-z0-9-]{1,64}$` at the route. `cwd` is resolved server-side from the live registry or the transcripts snapshot. `cwd` is never a request parameter.

#### `GET /api/sessions/{id}/helpers`

Returns `subagents` (the tree) and `children` (session summaries) of a recorded session, from SQLite only, so expanding a row never re-parses a transcript. `id` is validated like the detail route's, so a malformed one is 422. 404 when no transcript row exists for it.

#### `DELETE /api/sessions/{id}`

Local requests only: 403 otherwise. A valid token does not authorize a delete.

409 if `live.is_live_now(id)`. That is a fresh registry read, not the snapshot that is up to 1 second old. So a session that just started cannot be deleted on stale data.

404 if unknown. Otherwise it calls `claude_transcripts.delete_transcript` under the refresh lock. That removes the transcript file, the session's `<session id>/` folder (subagent transcripts and tool results) and its transcript and subagent rows in both stores. Child sessions are kept: their link now names a missing session, so they list as top-level orphans. It then calls `session_log_store.purge_session`, which deletes the session's rows in the log tables (checkpoints, handovers and the last handover failure). The follow-ups and their steps stay, and so do the flags with their saved text and the notes (evidence outlives its session). See [History store](History-Store.md#the-session-log).

### Timeline and session log

The code is `api/app/routers/session_log.py`, `api/app/services/session_log_service.py` and `api/app/domain/timeline.py`. The tables are in [History store](History-Store.md#the-session-log). Reads follow the usual access rules. Every write below needs a local request, like the delete routes: any other caller gets 403, even with a token.

#### `GET /api/timeline`

Returns `{cards, counts, range, months}`, one card per session whose last update is in the window, newest first. Query parameters:

- `range`: `day`, `week` (the default) or `month`, counted back from now.
- `months`: repeatable `YYYY-MM` (UTC). It replaces `range`.
- `project`: repeatable, matches a session's project name.
- `status`: `all` (the default), `ongoing` (working, working-in-background, needs-you and your-turn), `handed-over` or `ended`. `completed` is the old name of `ended` and is still accepted. A session with no status matches only `all`.
- `flagged_only`: keep only sessions whose `flag_count` is above 0.

A bad value is 422. A card has `session_id`, `title`, `project`, `git_branch`, `worktree`, `folder`, `folder_exists`, `started_at`, `updated_at`, `why` (the first prompt, cut at 400 characters), `status`, `status_label`, `quiet_minutes`, `latest_checkpoint` (`id`, `created_at`, `summary`, `state`, `source`, plus `error` when `state` is `failed`, or null: the newest attempt), `last_summary` (the newest checkpoint whose `state` is `ok`, in the same shape, or null), `checkpoint_count`, `flag_count` (flagged messages and checkpoints, plus the follow-ups flagged on the session itself that are not Done), [`follow_up`](#the-follow_up-links), `handover` (`created_at`, `pointer`, `follow_up`, `follow_up_error`, `resume_prompt`, `resume_prompt_reason`, or null) and `handover_failure` (`created_at`, `error`, or null: the last failed attempt, while the session is still `your-turn` and unchanged since). A session in the live registry takes its typed status from it (null for an unlisted word), and a session with an open handover is `handed-over` unless a turn is running or a question waits; any other session that is not live is `ended`. `counts` has one entry per status (the six statuses) and `status_counts` one per Status option (`all`, `ongoing`, `handed-over`, `ended`), both over the cards that pass every filter except `status`.

#### Progress report

`GET /api/progress-report` is built by `progress_report_service.get_report` from the Timeline cards, so it covers the same sessions as `GET /api/timeline` for the same filters (`range`, `months`, `project`, `status`, `flagged_only`). Extra parameters: `include_ongoing` (default false) adds a Still going list per project, and `group_by` is `project` (the default: one section per project, A to Z) or `time` (one "All projects" section). `status` is optional (`all`, `ongoing`, `handed-over`, `ended`; `completed` is read as `ended`). A bad value is 422.

It returns `{range_label, markdown, projects, completed_count, ongoing_count, status_counts}` (each finished item also carries `status`, and every item carries [`follow_up`](#the-follow_up-links) and `flag_count`, counted as on a Timeline card), where `status_counts` is the Timeline's count per Status option. Each project has `name`, `completed` (newest first: `session_id`, `title`, `why`, `project`, `git_branch`, `completed_at`, `when`, `status`, `outcome`, `outcome_text`) and `ongoing` (`session_id`, `title`, `status`, `status_label`, `quiet_minutes`, `note`, ...). A task is completed when its session is Ended or Handed over; every other status is ongoing. `markdown` is the one text of the report, written by `api/app/domain/progress_report.py`; the dashboard's Copy as text and the MCP tool `get_progress_report` both hand out exactly this string. Times in it follow the server's local time zone.

The route adds two keys that `get_report` and the MCP tool do not carry: `missing_notes` (`{count, session_ids}`: the finished sessions in range without a summary) and `run` (the Summarise missing notes batch, or null). Neither reaches `markdown`, and building them calls no Claude.

`POST /api/progress-report/summarise-missing/estimate` takes the range filters (`range`, `months`, `project`, `flagged_only`) and optional `session_ids` and returns one combined estimate: `{model, input_tokens, reply_cap_tokens, sessions, total_missing, nothing_new}`, for at most the 10 newest sessions. `POST /api/progress-report/summarise-missing` takes the same body plus `confirmed: true`, answers 202 with `{run}` and works on a thread. It is 409 "Already running." for a batch in flight and 409 "Every finished session already has a summary." when none is missing. `GET /api/progress-report/summarise-missing` returns `{run}` for polling (`run` has `state`, `progress: {done, total, failed}`, `error`, `finished_at`; null before the first). All three are local requests only.

`outcome` is the pull request of the session's branch: `{kind: "pull-request", number, state, url}` with `state` `merged`, `open` or `closed`, or null. `outcome_service` runs `gh pr list --head <branch> --state all` in the session's own folder (taken from its transcript, never from the request) through `RepoCli.pr_for_branch`. A merged pull request wins over an open one, an open one over a closed one. A session without a branch, or on `main`, `master` or `HEAD`, has none. Answers are cached for 5 minutes (1 minute when there was none or `gh` failed), a report looks up at most 30 branches, and a failure of `gh` leaves the outcome null; it never fails the report.

`GET /api/sessions/{id}/outcome` returns `{outcome}` for one session with the same lookup, for the Result row of an Ended Timeline card. An unknown session is 404.

#### Checkpoints and handovers

- `GET /api/sessions/{id}/checkpoints` returns `{checkpoints}`, newest first.
- `POST /api/sessions/{id}/checkpoints` takes `{summary, source, state, through_line, error}` and returns the row. An `ok` checkpoint needs a summary. An unknown session is 404.
- `POST /api/sessions/{id}/checkpoints/estimate` and `POST /api/sessions/{id}/handover/estimate` return `{model, input_tokens, reply_cap_tokens, nothing_new}` without calling Claude (local requests only). The handover estimate also takes an optional `{note, point}` and counts both (see the write route below); an empty body is valid. They are 404 for an unknown session, 409 with the reason for a status that turns the actions off, and 500 `{error: "estimate_failed", message}` when the transcript cannot be read.
- `POST /api/sessions/{id}/checkpoints/summarise` writes the session's summary (local requests only). The body must be `{confirmed: true}`, else 422 and nothing runs. It answers 202 with `{run}` and works on a thread; the result is on the card's `claude.run`. Errors: 404, 409 with the status reason, 409 "Already running.". A session with no new text fails the run with "Nothing new to summarise".
- `GET /api/sessions/{id}/handover` returns the latest handover (or, with `?file=<name>`, the one saved under that file name), or 404, with `pointer`, `follow_up`, `follow_up_error`, `resume_prompt` and `resume_prompt_reason`. The resume prompt is two lines, `Continue the work in <file>.` and `Read that note first. (Ledger follow-up FU-<n>)`, never the handover text. `<file>` is the handover's file name when the session's folder exists and its project memory holds the file, else the full path. It is null when no file was saved (reason "No handover file was saved") or the follow-up is Done.
- `POST /api/sessions/{id}/handover/follow-up` (local requests only) makes the follow-up of the latest handover after "The follow-up could not be created" and answers `{follow_up: {id, title, status}}`. It returns the existing one when there is one and makes no Claude call. 404 without a handover, 409 when it fails.
- `POST /api/sessions/{id}/handover` takes `{text, pointer}`, saves the handover, makes its follow-up and answers `{handover, follow_up}`. `follow_up` is `{id, title, status}`, or `{error}` when only the follow-up failed.
- `POST /api/sessions/{id}/handover/write` writes the handover (local requests only). The body is `{confirmed: true, note, point}`; `note` (at most 20,000 characters) and `point` are optional. `point` names where the work stopped with exactly one of `{message_index}`, `{checkpoint_id}` and `{started: true}`. It answers 202 with `{run}`; when the run is done, `run.result` is `{handover, follow_up}`; `follow_up` is the handover follow-up `{id, title, status}` it made or updated (a new handover of a session whose own handover is still Waiting updates that follow-up, and any other one makes a new follow-up), or `{error}` when only the follow-up failed (the handover is still saved). With a `note` or a `point`, that follow-up gets the note and the point is flagged with it, in one transaction. A failure saves no handover, follow-up or flag and leaves the reason on the card. Errors as for summarise, plus, before anything runs and on the estimate too: 404 for an unknown point, 409 for one already flagged and 422 for one that cannot be flagged. A Handed over session is allowed and replaces its latest handover, and an Ended one works.
- `GET /api/sessions/{id}/handover/run` returns `{run}`, the handover run as the write route answers it, with its `result` or `error` once it ended. It is what a page polls to follow one run. The run also carries `request: {note, point}`, what the write route was asked with (`note` trimmed, `point` as sent or null), so that Try again can ask the same. The same holds for a handover run on a card's `claude.run`. It is kept in memory only, so a restart forgets it. `run` is null when this server knows of no handover run of the session: none was started, the server restarted, or a later summary run took its place. 404 for an unknown session. It follows the read rules of `GET .../handover` and records nothing.

The old `POST .../checkpoints/retry` and `POST .../handover/retry` routes are gone: they ran Claude at once with no estimate. A card has a `claude` field: `summarise` and `write_handover` (`enabled`, `reason`, plus `again` on the second) and `run` (`action` `summarise` or `handover`, `state`, `model`, `error`, `finished_at`, `result`, or null). See [Live sessions and prompts](Live-Sessions-And-Prompts.md#claude-on-request).

#### Follow-ups

The code is `api/app/routers/follow_ups.py`, `api/app/schemas/follow_ups.py`, `api/app/services/follow_up_service.py`, `api/app/services/continue_service.py` (the prompt route) `api/app/services/issue_service.py` (drafts and GitHub issues) and `api/app/services/linked_issue_service.py` ([linking existing issues](#linking-existing-issues) and [checking them](#checking-linked-issues)); the tables are in [History store](History-Store.md#follow-ups-and-their-events). A [follow-up](../../Glossary.md#follow-up) has a kind (`fix-later`, `bookmark` or `handover`) and a status (`waiting`, `picked-up` or `done`).

A follow-up is `{id, kind, title, note, project, status, issues, created_at, updated_at, flagged_in, current_session, steps, flags, notes, handover, suggestion, waiting_since}`. `waiting_since` is the time (ISO, UTC) of the newest handover note of a Waiting handover, and null on every other follow-up; a reopen does not change it. [`suggestion`](#the-suggestion) is the likely continuation of a Waiting handover, or null. `flagged_in` (where it came from) and `current_session` (the session that continues it) are `{session_id, title, deleted, status, status_label, folder, folder_exists, how, at}` or null. `steps` are the events that are not undone, oldest first, each `{id, action_id, kind, how, at, session_id, session_title, session_deleted, session_status, session_status_label, pointer, undoable}`. `flags` are the message and checkpoint flags it came from, oldest first. `issues` are its [linked issues](#linked-issues), in the order they were linked. `handover` is null except on a handover, where it carries the writing session, its folder and the resume prompt.

| Route | Body | Answer and errors |
|---|---|---|
| `GET /api/follow-ups?status=&kind=&session_id=` | | `{follow_ups}`, newest first; 422 for an unknown status or kind |
| `GET /api/follow-ups/{id}` | | `{follow_up}`; 404 |
| `GET /api/follow-ups/{id}/trace` | | `{follow_up, current_session, suggestion, events, markdown}` with no handover text and no issue title; `markdown` is the UTC text the MCP tool `get_follow_up_trace` returns |
| `POST /api/follow-ups` | `{session_id, kind, note, title, github_issue, issue_links}` | 201 `{follow_up, action_id, github}`: flags a session as Fix later or Bookmark, as often as wanted; 404 for an unknown session |
| `POST /api/follow-ups/done` | `{items: [{id, link_session_id?}]}`, 1 to 500 | `{follow_ups, action_id}`: [several handovers at once](#several-handovers-at-once) |
| `POST /api/follow-ups/undo` | `{action_id}` | `{follow_ups, skipped, action_id}`: undo of an action over [several](#several-handovers-at-once) |
| `POST /api/follow-ups/{id}/prompt` | | the prompt to continue it (below); 404, 409 when Done |
| `POST /api/follow-ups/{id}/link` | `{session_id}` | `{follow_up, action_id}`; 404 for an unknown session, 409 when done or already linked to it |
| `POST /api/follow-ups/{id}/done` | none, or `{link_session_id}` | `{follow_up, action_id}`; with `link_session_id` (the suggestion the page showed) that session is linked too, both under one `action_id`; 409, with nothing changed, when already done or when that session is no longer the suggestion |
| `POST /api/follow-ups/{id}/dismiss` | `{session_id}` | `{follow_up, action_id}`: "No, keep waiting" to the suggestion; 409 when the session is no longer the suggestion |
| `POST /api/follow-ups/{id}/reopen` | | `{follow_up, action_id}`; 409 when not done |
| `POST /api/follow-ups/{id}/undo` | `{action_id}` | `{follow_up}`: takes back a link, a pickup, a declined suggestion, Mark done or Reopen (`undoable` on the step says which); undoing a link also takes a later Mark done; 409 when already undone, or older than a reopen that still counts |
| `POST /api/follow-ups/{id}/restore` | `{action_id}` | `{follow_up}`: puts back an undone link, pickup or declined suggestion, with the Mark done the same undo took; 409 once any other step was recorded or undone on the follow-up, or when the action is not an undone link, pickup or declined suggestion |
| `POST /api/follow-ups/{id}/github-issue` | `{target_id, title, body}` | `{follow_up, url}`, where `url` is the new issue's link |
| `POST /api/follow-ups/draft` | `{note, session_id, message_index, checkpoint_id, started}` | `{title, prompt, issue_body}` |
| `GET /api/issue-repo?project=` | | `{repo}`: `{provider, label}`, or null |
| `POST /api/issue-links/read` | `{text, project, linked}` | `{issues, left, error}`; saves nothing |
| `POST /api/follow-ups/{id}/issues` | `{text}` | `{follow_up, added, left, error}`; 404 |
| `DELETE /api/follow-ups/{id}/issues/{issue_id}` | | `{follow_up}`; 404 when the follow-up has no such issue linked |
| `POST /api/follow-ups/{id}/issues/{issue_id}/restore` | | `{follow_up}`; 404, 409 when the issue was linked again or is not removed |
| `POST /api/follow-ups/{id}/check-issues` | | `{follow_up, reached}`: [checks the linked issues](#checking-linked-issues); 404, 409 while a check of it runs, 422 with nothing linked |

Every POST here is a local request: 403 for another device even with a valid token. Reads never write. A pickup is noticed with no request, by the backend's pickup loop (see [Live sessions and prompts](Live-Sessions-And-Prompts.md#handover-writer)).

`draft` is made without a model from the note and the session's title, project, branch and first prompt (`api/app/domain/issue_draft.py`). At most one point is optional: `message_index` (the prompt and body then name that message with its role, time and excerpt), `checkpoint_id` or `started`. With a session the note may be empty, and the draft then comes from the flagged text, else the session's title. It saves nothing. 422 for an empty note without a session, for two points or a point without a session; 404 for an unknown session, checkpoint or message (or a tool call).

`github-issue` runs `gh issue create` in the repo target's folder (from `GET /api/repo-targets`) and adds the issue to the follow-up's linked issues, so a follow-up that has one takes another; the status does not change. 409 with the reason when `gh` fails (missing, signed out), and nothing changes then. 409 also when the issue was created but its link cannot be read or saved; that reason names the link.

##### Linked issues

A linked issue is `{id, provider, host, repo, number, url, label, status, title, error, checked_at}`. `provider` is `github` or `gitlab`, and `label` is `owner/repo #12`, with the server in front for any host other than github.com and gitlab.com. `status` is `not-checked`, `open`, `closed` or `not-planned`. `title` is empty and `checked_at` is null until a check saved them, and `error` is empty unless the last check failed ([Checking linked issues](#checking-linked-issues)). A follow-up with no linked issue has an empty `issues`.

The trace leaves `title` out, because other people write an issue's title and the MCP tool would hand it to Claude.

##### Linking existing issues

Of the five routes for linking, every one but `GET /api/issue-repo` is for this PC only. None of them asks GitHub, GitLab or any other server, so they work offline, and whether an issue exists is not checked. The only command run is `git remote get-url origin`. An added issue is `not-checked`. Adding, removing and restoring work on a follow-up of any kind and status, write no event and leave the status as it is.

`text` is at most 4,000 characters (422 beyond that). It is split on spaces, commas and line breaks, and `parse` in `api/app/core/linked_issue.py` reads each entry as one of these:

- A github.com link of the form `owner/repo/issues/<n>`.
- A GitLab link ending in `/-/issues/<n>` or `/-/work_items/<n>` on any server, and without the `/-/` part on a server with `gitlab` in its name.
- A number, with or without `#`, in the repo of the follow-up's project.

A query or an anchor is ignored. Everything else is refused, such as a pull request, another GitHub server or a link with a user name. A refused entry is not a 4xx: the valid entries are linked, `left` holds the refused ones as typed, and `error` is the reason of the first one (null when none). An issue already linked is refused, as is one past 50 linked issues on a follow-up. `added` holds the new ids.

A project's repo is the one `origin` of the known projects with its name, when it is on github.com or on a server with `gitlab` in its name. Without one, or with projects of that name that have different repos, `repo` is null and a number is refused. `label` is the repo as an issue's `label` names it, without the number.

`/api/issue-links/read` serves a dialog that has no follow-up yet. `linked` is the links it holds already, at most 50, and each must be one issue link (422 otherwise). Its `issues` are `{provider, host, repo, number, url, label}`.

##### Checking linked issues

`check-issues` is the only thing that asks GitHub or GitLab for an issue's status, and only when the user calls it from this PC. It covers every linked issue of the one follow-up, with at most 4 asked for at once and 20 seconds for each command, so 50 issues take about four minutes at the worst. [Security](Security.md#which-servers-a-check-contacts) lists what is run and which servers it may reach.

Each issue gets `status`, `title` and `checked_at`, one time for the whole check. An issue that cannot be read keeps its last `status` and `title`, gets the new `checked_at`, and `error` says why until a later check works:

| `error` | Meaning |
|---|---|
| `not-found` | No access or no such issue (HTTP 403, 404 or 410), a GitHub number that is a pull request, or an answer with another number, as for a moved issue |
| `no-cli` | `gh` or `glab` is missing or not signed in to that server, or the issue is on a GitHub server other than github.com |
| `unreachable` | The server could not be reached, or a command took longer than 20 seconds |
| `failed` | Anything else, an answer that cannot be read included |

When every issue is `unreachable`, nothing is saved and `reached` is false, so the statuses and check times stay as they were. A title has control characters removed and is cut to 300 characters. A check writes no event and leaves the follow-up's status and `updated_at`.

##### The suggestion

`suggestion` is `{session_id, title, started_at, shared_file, shared_count}` or null, on every follow-up answer: the list, one, the trace and the answers of writes (so the MCP tool `get_follow_up_trace` carries it too). Only a Waiting handover has one. It is a session of the same project that started after the newest handover and edited a file that the handed-over session edited: the one sharing the most files, then the one started first. `shared_file` is the name, without folders, of the shared file the suggested session edited last. The project is that of the handed-over session's row, so a worktree of the repo is the same project.

Never suggested: the handed-over session, child sessions, the Ledger's own headless runs, a session with no transcript row, a session the user said no to (until that no is undone), and a session the Ledger found and the user undid. A session linked by hand and then undone is suggested again.

It is worked out when the follow-ups are read and is not stored, with a fixed number of queries for a list of any length. `api/app/domain/continuation.py` is the match and `api/app/services/suggestion_service.py` gathers its input. `dismiss` and `done` with `link_session_id` work it out again inside their write.

##### Existing issues saved with a flag

`POST /api/follow-ups`, `POST /api/sessions/{id}/message-flags`, `POST /api/sessions/{id}/checkpoint-flags` and `POST /api/notes/{id}/flag` take an optional `issue_links`, at most 50 full issue links, for a Fix later or a Bookmark. The server parses each link again, so a number is not accepted here. The issues are saved in the same transaction as the flag and its follow-up, in the order sent.

The whole request is 422, with nothing saved, when an entry is not one issue link or names an issue already in the list, in any form or letter case. `detail` says which of the two it was.

A new GitHub issue asked for in the same request comes after them. When GitHub does not create it, the follow-up is still saved with the linked issues.

##### A GitHub issue asked for with a flag

`POST /api/follow-ups`, `POST /api/sessions/{id}/message-flags` and `POST /api/sessions/{id}/checkpoint-flags` take an optional `github_issue` (`{target_id, title, body}`), for a Fix later only (422 on a Bookmark, before anything is saved). The follow-up is saved first, titled with the issue's title, then `gh` is called in the same request. `github` in the answer is null (not asked for), `{url}` or `{error}`. A refusal (`gh` failing, an unknown target, a blank title) is still 201: the follow-up stays without that issue, and `POST .../github-issue` tries again.

##### Several handovers at once

`POST /api/follow-ups/done` marks Waiting handovers done under one `action_id`, in one transaction: all or none. An item's `link_session_id` (the suggestion the page showed) links that session too. `follow_ups` are in the order sent. 404 for an unknown id. 422 for an empty list, more than 500 items, an id listed twice or a follow-up that is not a handover. 409 `{detail, conflicts: [{id, title, reason}]}` when one is no longer Waiting (`not-waiting`) or its session is no longer its suggestion (`suggestion-changed`).

`POST /api/follow-ups/undo` takes that `action_id` and undoes it on every follow-up where no step came after it. `skipped` names the others as `{id, title}`, and they stay as they are. One already undone through `POST /api/follow-ups/{id}/undo` is in neither list. 404 for an unknown action, 409 when nothing is left to undo.

##### The prompt to continue a follow-up

`POST /api/follow-ups/{id}/prompt` takes no body and is a POST because it writes a file. It answers `{prompt, reason, file, folder, folder_exists, same_session}`:

- `prompt` is the text for a new session, or null with a `reason` (a handover whose file was not saved or can no longer be found). It names the follow-up as `(Ledger follow-up FU-<n>)`, which is how the pickup is found. The wording is in `api/app/services/handover_files.py`.
- A prompt of any kind lists every linked issue under a line `Linked issues:`, one `- GitHub <repo> #<n>: <link>` or `- GitLab <server>/<repo> #<n>: <link>` each, never shortened and without titles or statuses, because other people write the titles. In a Fix later and a Bookmark the list stands before the line that names the file; when the whole would pass the limit below, and in a handover, it comes after the last line. A Bookmark with a flagged point and linked issues has `from <session>, <time>.` on a line of its own. Without linked issues the prompt says nothing about issues, and the resume prompt of a session card never lists them.
- `file` is what the prompt names: the file name alone when `folder` exists and its project memory holds the file, else the full path. It is "" when none could be saved, and the prompt then holds the note and the flagged text.
- `folder` is where to start the new session ("" when no session says).
- `same_session` is `{session_id, title, folder, state}` or null, for the session that continues the follow-up, else the one it was flagged in or handed over from. `state` is `available`, `open` (its process runs now), `deleted` or `folder-gone`.

A Fix later or a Bookmark gets a note file, `followup-<title>-fu<n>.md`, in the project memory folder of `folder`, with the title, note, flagged text, where it was flagged and every linked issue, listed as in the prompt. A later call rewrites the same file under its first name. It is never listed in `MEMORY.md`, and flagging alone writes none.

Every quoted text in a prompt is cut to its first line, so that the prompt without its list of issues stays within 560 characters. The scanner keeps 600 characters of a session's first prompt, and the number must be inside them, so a list that does not fit goes after it. The list itself is never cut: a follow-up holds at most 50 issues.

#### Messages and message flags

The code is `api/app/routers/message_flags.py`, `api/app/services/message_flag_service.py` and `api/app/repositories/message_flag_store.py`; the table is in [History store](History-Store.md#the-session-log).

- `GET /api/sessions/{id}/messages?offset&limit` returns `{messages, offset, next_offset, has_more}`, a page of the transcript's text and tool-result messages (tool calls are left out). `offset` and `limit` (default 100, at most 200) count every message with tool activity included, so a message's `index` is the same in any page and `next_offset` is where the next page starts. Each message has `index`, `entry_uuid`, `block_position`, `role`, `kind`, `time`, `text`, `truncated` and `flag` (`{id, session_id, message_index, flagged_at, note, follow_up_id, follow_up_title, follow_up_kind, follow_up_status, issues}` or null). 404 when the transcript is gone or the session unknown. It follows the usual access rules (see [Security](Security.md#message-text-and-flag-writes)).
- `POST /api/sessions/{id}/message-flags` takes `{index, kind, note, github_issue, issue_links}` and answers 201 with `{flag, follow_up, github}`. `kind` is `fix-later` or `bookmark`, and `note` is at most 20,000 characters. For `github_issue` and `github` see [A GitHub issue asked for with a flag](#a-github-issue-asked-for-with-a-flag), and for `issue_links` [Existing issues saved with a flag](#existing-issues-saved-with-a-flag). The server reads the message itself and keeps a 400-character excerpt; a body with an `excerpt` is 422. 404 for an unknown message, 422 for a tool call or a `github_issue` on a bookmark, 409 when the message is already flagged.

A flag cannot be removed. The user marks its follow-up done instead.

#### Checkpoint flags

The code is `api/app/routers/checkpoint_flags.py`, `api/app/services/checkpoint_flag_service.py` and `api/app/repositories/checkpoint_flag_store.py`; the table is in [History store](History-Store.md#the-session-log). A checkpoint flag marks one row of a session's checkpoint history: a checkpoint, a note the session wrote itself (a checkpoint with source `session`) or the Started row. `GET /api/sessions/{id}/checkpoints` is unchanged.

- `GET /api/sessions/{id}/checkpoint-flags` returns `{flags}`, each `{id, session_id, checkpoint_id, row_kind, row_at, excerpt, note, flagged_at, follow_up_id, follow_up_title, follow_up_kind, follow_up_status, issues}`. It follows the usual access rules and answers an empty list for a session with no flags, deleted or not.
- `POST /api/sessions/{id}/checkpoint-flags` takes `{checkpoint_id | started: true, kind, note, github_issue, issue_links}` and answers 201 with `{flag, follow_up, github}`. `kind` is `fix-later` or `bookmark`, and is required. The server reads the row itself and keeps a 280-character excerpt (a checkpoint's summary, or the transcript's first prompt for the Started row); a body with an `excerpt` is 422. 422 for a note over 20,000 characters, when both or neither row is named, for a `github_issue` on a bookmark, or when the checkpoint has no summary (a failed one). 404 for an unknown checkpoint (or one of another session) or an unknown session. 409 when the row is already flagged.
- `PATCH /api/checkpoint-flags/{id}` takes `{note}` (at most 20,000 characters, else 422) and edits the note. 404 if unknown.

Every write here is a local request: 403 for another device even with a valid token. A checkpoint flag counts once in `flag_count` while it exists, like a message flag.

#### Notes

The code is `api/app/routers/notes.py`, `api/app/services/note_service.py` and `api/app/repositories/note_store.py`; the table is in [History store](History-Store.md#the-session-log). A note is text the user wrote by hand, of type Log or Thought. The Ledger never summarises or changes it.

- `POST /api/notes/{id}/flag` takes `{kind, note, issue_links}` and answers 201 with `{note, follow_up}`: it flags a note once as Fix later or Bookmark. The follow-up is titled by the first line of the typed `note`, else of the note's text, and holds that text; the note stays as it is. 422 for `handover` or another kind, 404 for an unknown note, 409 when it is already flagged. Every note row carries `flag_follow_up`, null or `{id, kind, status, title}`.
- `POST /api/notes` takes `{text, kind, session_id, next_action, remind_on}` and answers 201 with `{note}`. Only `text` is required, and `kind` is `log` or `thought` (the default). `remind_on` is a day, `YYYY-MM-DD`, stored as `remind_at` at 08:00 local time of that day, converted to UTC. 422 for blank text, another `kind`, a bad day, or a day before today (today is allowed). 404 for an unknown session (a live or a stored one passes).
- `PATCH /api/notes/{id}` edits a saved note (Add details) and answers `{note}`. It takes any of `text`, `session_id`, `next_action` and `remind_on`; only the fields sent change and `null` clears a session or the reminder. The rules are those of `POST`: 422 for blank text or a past day, 404 for an unknown note or session. The type never changes.
- `DELETE /api/notes/{id}` is Undo: it removes the note. A note the upgrade turned into a Fix later takes that follow-up with it while nothing else uses it. 404 if unknown.
- `GET /api/notes?session_id&follow_up_id` returns `{notes}`, oldest first, of that session and/or on that follow-up (every note when neither is given). It feeds a session's checkpoint history.
- `GET /api/notes/due` returns `{notes}` whose `remind_at` has passed and that are not Done, earliest first.
- `POST /api/notes/{id}/done` sets `done_at`; the note never returns to the due list. `POST /api/notes/{id}/snooze` takes `{until: "hour" | "tomorrow"}` and moves `remind_at` to one hour from now or to 08:00 local tomorrow (422 for another value, 409 for a note already Done). 404 if the note is unknown.

Every write here is a local request: 403 for another device even with a valid token. A note tagged to an issue before the upgrade is listed in its follow-up's `notes`.

### Projects

#### `GET /api/repo-targets`

Returns `{targets: [{id, label, kind, path, project_path}]}`, the repos Write an issue can file into: each listed project whose folder exists, then its worktrees. `kind` is `project` or `worktree`, and `project_path` is the repo the row belongs to. It takes no parameters, so the folders offered are the known projects', never a request's. The ids are what `POST /api/follow-ups/{id}/github-issue` accepts as `target_id`. The list is recomputed on every call, so a removed project drops out. The code is `api/app/routers/repo_targets.py`, `api/app/services/repo_target_service.py` and `api/app/domain/repo_targets.py`. Reads follow the usual access rules: a local request or the token.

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

The Model Context Protocol endpoint, for MCP clients such as Claude Code. It takes JSON `POST`s only in practice (the SDK runs stateless, with JSON responses and no redirects). It serves read-only tools and two that write for the calling session, `log_checkpoint` and `save_handover`. The code is `api/app/mcp/`.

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
