# Design

## Context

See proposal.md for why. Facts about the current code that shape the approach:

- A portal session is `claude --session-id <uuid> --settings <guard file>`, spawned by a separate **session host** process in a pseudo-terminal, with the folder as its working directory. The host outlives backend restarts; the backend talks to it over a control socket (`terminal_host_client.py`).
- The portal session id *is* the Claude session id. `routers/live.py` adds `terminal_id` to a Live item when `session_id` is in the host's running set. That is the only link between the two lists.
- Start targets come from `terminal_target_service.list_targets()`: listed projects plus worktrees found on disk under the recognized worktree folders (`.trees` is one in this repo).
- The Live list comes from `LiveSnapshot`, built from Claude's registry `~/.claude/sessions/<pid>.json`. A session that ends leaves the registry, so nothing remembers it. Transcript rows (`load_transcripts`) hold each session's `cwd`.
- Exited portal sessions already stay listed for `EXITED_RETENTION_SECONDS` (600).

## Goals / Non-Goals

**Goals:**
- Reuse the existing target list, host and guard for every new start mode, so the safety rules stay in one place.
- Keep the browser unable to name a path: it sends ids, names and types only.
- Change the API additively, so an older frontend or widget keeps working.

**Non-Goals:**
- Attaching the portal to a session running in the user's own console. Not possible; Resume starts a separate portal process instead.
- Saving the ended-session list across backend restarts (decided: memory only).
- Our own past-session picker. Resume uses Claude's picker in the terminal.

## Decisions

### Start modes are an argv choice in the host

The start request gains `mode` (`new` default, `continue`, `resume`) and optionally `resume_id`. The host builds argv per mode: `new` keeps `--session-id`; `continue` adds `--continue`; `resume` adds `--resume` (picker) or `--resume <id>`. All keep `--settings` so the guard hook applies. `--session-id` is dropped for the last three because Claude does not accept it with them.

Alternative considered: always pass `--session-id` and add `--fork-session` on resume. Rejected as the default: a fork starts a *new* session, which is not "resume where I was".

### Linking a terminal to its Live entry: spike first, then pick

**Spike result (task 1.1, real runs of Claude Code on 2026-11-30):** `--resume <id>` and `--continue` both keep the original session id. `--session-id` beside them is refused ("also needs --fork-session"), so the portal cannot choose the id for those modes. Consequence: `resume <id>` needs no linking change (option 1); `continue` and the picker still need option 2 (process matching), because the id is not known up front. Only `claude -p` output was checked; the interactive registry file was not.

With resume and continue the portal no longer chooses the session id, so `terminal_id = session_id` may stop matching. Order of preference:

1. The id is unchanged by resume: nothing to do for `--resume <id>`. Continue and the picker still do not know the id up front.
2. Match by process: the registry gives each live session's `pid`; the host knows the pid it spawned. A registry pid that is a descendant of a host session's pid links them, whatever the id.
3. Last resort: match by folder and start time.

The linking code stays in one function that the Live router and the Terminals list both call, so the choice is made once.

### Create worktree runs git on the server, with strict inputs

A new `infra` wrapper runs `git -C <repo root> worktree add <root>/.trees/<name> -b <type>/<name>` as an argument list, never through a shell, with a timeout. The path and branch are built by the server from the validated name and type (`[A-Za-z0-9_-]`, bounded length). Before running it checks that the folder and the branch do not exist and that `.trees` is in the recognized folder list. The base is whatever is checked out in the root, as in the user's script. The repo root is the project's group root from `start_targets`, so a project entry that is itself a worktree creates under its parent repo.

The wrapper returns git's stderr on failure and the service turns it into a refusal. After success the new folder is resolved as a target through the normal list and started like any worktree. If starting then fails (for example the session limit), the worktree is kept and its path is named in the error, so nothing is silently deleted.

Alternative considered: `claude --worktree`. Rejected: it uses `.claude/worktrees` and its own branch names, not the user's `.trees` and `<type>/<name>` convention.

### Ended sessions: a small in-memory memory fed by the live snapshot

A pure class in `domain` (for example `SessionMemory`) takes each fresh live read plus a clock. It records id, folder, label and last-seen per live session; a session present before and absent now becomes exited with an end time; entries older than ten minutes are dropped. `deps` wires it into `LiveSnapshot`'s refresh so it sees every poll (the widget and Live page already poll), not only when the Terminals page is open.

The Terminals list endpoint merges three sources: portal sessions from the host, live sessions that are not portal-run, and remembered ended ones. A portal session wins over any memory entry with the same id. Each row gets `origin` (`portal` or `terminal`) and, for terminal rows, `session_id`; existing portal fields are unchanged. Terminal rows carry no exit code.

Alternative considered: derive "ended" from transcript timestamps. Rejected: a quiet session and an ended one look the same.

### Resume resolves its folder on the server

`POST /api/terminals/resume {session_id}` looks the session up in the live snapshot (cwd) or the transcript table (`cwd`), then requires that folder to equal or sit inside a current start target, using the existing path comparison helpers. The session runs in the *exact* original folder because Claude finds sessions by folder; the guard root is the containing target's project. A missing folder gives a refusal the UI shows as a disabled button (the list row carries `folder_exists`). The "original still running" warning is the client's job, driven by the row's status; the server does not need to block it.

### Version check for the session host

The host survives backend restarts, so after an update the backend may talk to an older host that ignores `mode` and would silently start a plain new session. The host info file gains a protocol number; the client refuses a non-`new` start with a clear message ("restart the session host") when the number is missing or too low.

### Frontend

`TerminalsPage` replaces the single Target select with Project, Worktree (existing plus "+ new…" revealing name and type fields) and Mode. Rows branch on `origin` and `status`: Open only for running portal rows; Resume for exited rows and running terminal rows (the latter behind `ConfirmDialog`). `LiveControl` shows Resume for a live item with no `terminal_id`. Types in `web/src/api/types.ts` mirror the new JSON in the same change.

## Risks / Trade-offs

- [Resume/continue break the Live link] → the spike decides between id, process and folder matching before other work depends on it.
- [Two Claude processes on one session] → explicit confirmation when the original still runs; nothing stops the user choosing it.
- [Older host ignores the mode] → protocol number check, refusal instead of a silent new session.
- [Memory forgets terminal sessions after a restart] → accepted; their transcripts remain and the mode picker's Resume still reaches them.
- [A session that ends between two live polls is never seen live] → polled on every snapshot refresh, whose interval is short; accepted for the rare gap.
- [Git runs on user input] → argument-list invocation, character whitelist, server-built paths, existence checks, timeout.
- [Folder from history could be stale or tampered] → it must still resolve inside a current target, and the guard applies in the new session.

## Migration Plan

Additive API: the start body gains optional fields; list rows gain fields. Deploying the backend alone leaves the old host in place, which the version check handles. Rollback is reverting the change; no stored data is written.
