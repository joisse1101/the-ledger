# Backend: data layer

This page explains how the backend reads Claude Code's files from disk and keeps them in a SQLite snapshot. Read it to learn which module owns which data and how a refresh, a delete and a live-context read work.

> Requirements live in `openspec/specs/live-context-gauge/spec.md`, `openspec/specs/transcript-history/spec.md`. This page describes how the code meets them, not what it must do.

## Overview

These modules live in `api/` alongside the server, their only consumer. They are plain Python with no FastAPI or Starlette dependency of their own. Keeping them framework-free keeps the pure data layer testable and readable independent of the web framework wrapping it.

## `api/app/repositories/db/`

### What it is

It is the single SQLite-backed store that `claude_projects.py` and `claude_transcripts.py` both read from. They used to each scan and mtime-cache their own files on disk.

All of the disk-reading lives here: `~/.claude.json` and `~/.claude/projects/*/*.jsonl` parsing, the `_MODEL_PRICING` table, `sanitize_project_path()` and so on.

`_MODEL_PRICING` holds each model's input, output and cache-read price in dollars per million tokens. Cache writes have no price of their own there: they use multiples of the input price that all models share. A new model needs all three prices.

### Its files

- `paths.py` holds where files live.
- `connection.py` holds connections and schemas.
- `scanner.py` does the disk parsing.
- `snapshot.py` holds `refresh` and `startup`.
- `queries.py` holds reads and deletes.
- `history.py` holds the durable `history.db`.
- `connection.ensure_log_schema` adds the session-log tables to `history.db` only. See [History store](History-Store.md#the-session-log).

### Refreshing

`refresh()` rescans both sources. It resolves each transcript's `project` from the just-scanned project list. It matches the transcript's on-disk parent folder against `sanitize_project_path()`. It replaces the `projects` and `transcripts` tables' contents in one pass. It first records the edited files in `history.db`. It stamps a `meta.refreshed_at` timestamp. `refreshed_at()` reads that timestamp back.

This is the only place disk gets rescanned. It runs in three ways:

- explicitly, via `POST /api/refresh`
- once automatically, via `startup()` on process start
- on a periodic 10-minute `asyncio` loop task (see `api/app/refresh.py`)

`api/app/refresh.py` logs each completed rescan as the event `snapshot.rescan`, with a `trigger` of `startup`, `timer` or `manual` and its `duration_ms`. A timed rescan that raises is logged as ERROR `snapshot.refresh_failed` with its traceback, and the loop carries on with the next tick. The events are listed in the [logging catalog](Logging.md#sessions-projects-and-snapshot).

### Startup and the database file

`startup()` treats the database as a pure derived cache. It deletes any leftover db file from a previous run. It calls `refresh()` to rebuild it from disk. It registers an `atexit` handler to delete it again on exit, best-effort. `startup()` and its `atexit` hook also clean up the `-wal` and `-shm` files.

`db_path()` returns `ledger.db` inside the `.ledger` folder of the data folder (see below). By default that is `api/.ledger/ledger.db` (gitignored).

### The data folder

`api/app/core/data_dir.py` names the one folder that holds the backend's `.ledger` and `.history` folders. It picks the first of these that applies:

- The `LEDGER_DATA_DIR` environment variable, when it is set.
- `<stable home>/data`, when this copy is the stable (installed) copy.
- The `api/` folder, as before. This is what a checkout gets when nothing is set.

The stable home is `LEDGER_STABLE_HOME`, else `%LOCALAPPDATA%\Ledger`. A copy is stable when `ledger-release.json` sits at its repo root. `api/app/core/instance.py` reads that file and reports the role, version and commit.

Everything is built from the data folder, so setting it moves all of it together: `ledger.db`, `history.db`, `settings.json` and the dropped files in `transfer/`. The per-file overrides (`LEDGER_SETTINGS_PATH`, `LEDGER_TRANSFER_DIR`) still win for their own file. The default is worked out each time a path is asked for, not at import, so a test can set the variable with `monkeypatch`.

### Connections

`_connect()` sets `PRAGMA journal_mode=WAL` and a busy timeout. That suits the FastAPI server's concurrent-request model. Multiple browsers or phones read while a background `refresh()` writes.

### Reading

`load_projects()` and `load_transcripts()` just `SELECT * ... ORDER BY` these tables. They build dataclasses from the rows. They are cheap enough to call fresh on every request or rerun, with no caching of their own.

### Deleting

`delete_project()`, `delete_project_transcripts()` and `delete_transcript()` each mutate the real on-disk source first. They then delete just the matching row or rows from SQLite by key. They do not call `refresh()` again. A full rescan is not needed, since the key just removed from disk is exactly the key to remove from the db.

## `claude_projects.py`

It holds the `ClaudeProject` dataclass and query and delete functions for Claude Code's project data.

The data originally comes from `~/.claude.json`'s top-level `projects` map. That map has one entry per directory Claude Code has been run or trusted in. It reflects only that project's last session. It holds trust status, last session ID, CLI version, cost, start time, lines added and removed, and any project-scoped MCP servers.

`delete_project(project_path)` edits `~/.claude.json` directly, the real source of truth. It writes the file through `json_file.write_json_atomic()`, a temp file beside it that is then renamed over it, because a half-written file would break Claude Code's own config. It then removes the matching row from SQLite via `queries.delete_project_row()`.

## `claude_transcripts.py`

### What it holds

It holds the `ClaudeTranscript` dataclass and query and delete functions for session transcript data. The data is originally parsed line by line from `~/.claude/projects/<sanitized-cwd>/<session-id>.jsonl`. That covers every session that has ever run, including exited ones. The parsing itself lives in `snapshot.refresh()`.

The session ID stored for a file is the `sessionId` read from its lines, not the file name. So two files can carry the same ID, for example after a session is resumed into a new file. The snapshot keeps one row per ID, from the file with the latest `updated_at`.

### What the parsing derives

`started_at` and `updated_at` are the min and max line timestamp. `message_count` counts non-meta `user` and `assistant` lines.

`context` is the same latest-real-main-thread-turn figure `api/app/domain/context/` shows live, via `scanner._context_tokens`.

`cost` is Claude Code's own `cost-state` total when the transcript has a clean one (`cost_source` is `exact`). Only the last `cost-state` line counts, and it is trusted only when it is a running total: above $0, or with an entry in `modelUsage`. A $0 total with no per-model usage is a placeholder, so the session is estimated, even after an earlier real total (a placeholder written later means a new process started from zero). That total already includes the session's subagents, so nothing is added to it. Otherwise (`estimated`) it prices each turn's `message.usage` via `_MODEL_PRICING`, once per unique `message.id`, and adds the estimates of the session's subagents. Unrecognized models are skipped and named in `unpriced_models`, merged from the session and its subagents. `<synthetic>` responses (written locally by Claude Code, with no model call) are skipped before the price lookup, in the main thread and in subagents, so they are never named in `unpriced_models`.

### Subagents

`scanner.scan_subagents()` also globs `<project folder>/<session id>/subagents/agent-*.jsonl`, the transcripts of the Agent-tool subagents. It reads each file with its `agent-*.meta.json` beside it (`agentType`, `description`, `model`, `toolUseId`, `spawnDepth`). Every field is optional: with no side file the type is `unknown` and the model comes from the subagent's own turns. A file that cannot be read or holds no JSON line is skipped. Each file is memoized by `(size, mtime_ns)`, so a refresh re-reads only changed files.

A subagent record holds the session id, agent id, parent agent id, type, description, model, start and end times, message count, estimated cost, unpriced models and depth. Its cost is always an estimate. `scan_transcripts()` attaches the records to their session row as `subagents`; nothing is stored in SQLite yet.

A subagent is nested under the subagent whose file holds the `Agent` tool call named by its `toolUseId`. If no subagent file holds it (the call is in the main thread, or in no file), it has no parent agent and sits directly under the session. A link that would close a loop is dropped. `spawnDepth` is only a display hint and never places a subagent.

`model` is the model with the most main-thread responses. It counts once per `message.id`. It ignores `<synthetic>`. Ties go to the first seen.

`used_openspec` is set by a `/opsx:*` slash command, or an `openspec-*` or `opsx:*` Skill call, anywhere in the session.

### Edited files

The scanner also collects the files each session changed, so that two sessions that worked on the same thing can be found. The requirements are in `openspec/specs/session-edited-files/spec.md`. <!-- docs-check: ignore -->

A tool call counts when its name is `Edit`, `Write` or `MultiEdit` (field `file_path`) or `NotebookEdit` (field `notebook_path`), and its `tool_result` has arrived without `is_error`. `MultiEdit` is only in older transcripts. A refused or failed call is an error, so it does not count, and neither does a call with no result yet. Shell commands are not read. Edits in a subagent's transcript are cached with the rest of that file and count for the session, and so do the edits of every transcript file that carries the session's ID.

Each path is made relative to the repo, with `/`. The repo is the one a worktree or scratch session was split from, otherwise the folder the session was started in. The `<folder>/<name>` of a worktree inside it is stripped, so the main checkout and every worktree give one path. A file outside the repo, or in Claude Code's own folder (`~/.claude`, memory files included), is dropped. A Windows path is compared without letter case.

`scan_transcripts()` puts them on the session row as `edited_files`. `refresh()` and `backup_history.py` both write them to [the history store](History-Store.md#edited-files); `ledger.db` has no table for them.

`project` matches the on-disk parent folder against each project's `sanitize_project_path()`. It falls back to a guess derived from the cwd or folder.

`worktree` and `scratch` are described next.

### Worktree and scratch sessions

A session whose first `cwd` is under `<repo>/<folder>/<name>` is a worktree session or a scratch session. `<folder>` is `.claude/worktrees` or a folder in the worktree list, for a worktree. It is a folder in the scratch list (`.scratch` by default), for a scratch run. `api/app/core/worktrees.py`'s `parse_placement` recognises both with one pattern over both lists, and the folder closest to the repo root decides the kind. The session stores that `<name>` in `worktree` or in `scratch`, never both. Either way it belongs to its repo's project, instead of showing up as a project named after the worktree or the run. The match reads the recorded path only, so a scratch run whose folder is gone from disk is still placed. <!-- docs-check: ignore -->

The project list follows the same rule. Claude Code records every worktree directory as its own entry under `projects` in `~/.claude.json`, so `scanner.scan_projects` skips any path that `parse_placement` recognises, of either kind. Without that, each worktree or scratch run would appear on the Projects page next to its repo. A path under a folder that is not listed is neither, so it still shows as a project of its own.

`ClaudeTranscript.project_folder` is the `~/.claude/projects/` folder a transcript counts under. It is the transcript's own folder. For a worktree session it is the repo's, with the sanitized `/<folder>/<name>` suffix stripped off, via `paths.repo_folder_of_worktree`. For a scratch session the transcript folder can be deeper than the run, because the session may have started in a subfolder. So `paths.repo_folder_of_scratch` takes the part before the first sanitized `/<folder>/<name>` that ends the name or is followed by a dash. When no listed folder fits, `paths.project_folder` falls back to parsing `cwd`, for both kinds.

### The started-in folder

`ClaudeTranscript.folder` is the folder a session was started in, as a path, and `folder_exists` is whether it is still a directory. The Copy resume command uses them, because `claude --resume` only finds a session when it runs in that folder. `project_folder` cannot serve: it is a sanitized folder name, which cannot be turned back into a path, and the stored `cwd` is the last directory seen, which a `cd` may have moved below the start.

`paths.started_in_folder` walks from a `cwd` up through its parents and returns the first whose sanitized form is the transcript's own folder name, because Claude Code files a transcript under the sanitized start folder. A worktree or scratch session is filed under its own folder, not the repo's, so it reports the worktree or run folder.

The start folder is stored, in the `start_folder` column of `transcripts`. The scanner runs `started_in_folder` over the transcript's folders in the order first seen and keeps the first match, so a later `cd` out of the start folder does not change it. The very first `cwd` in a file is not always the start folder, which is why the match is used. `ClaudeTranscript.folder` returns the column. A row with an empty column falls back to `started_in_folder` on the last `cwd`, and `folder` is empty when that finds nothing either.

`folder_exists` is checked with `Path.is_dir()` each time a payload is built and is not stored.

The handover resume prompt is different: it names the handover file under the last `cwd`, because that is the project memory folder the file was saved in.

The `transcripts` table has a `scratch TEXT NOT NULL DEFAULT ''` column next to `worktree`. `history.db` gains it through the additive `ALTER TABLE` list in `connection.ensure_history_schema`. The upsert and snapshot column lists and `ClaudeTranscript.scratch` carry it, and the member and delete queries select it.

### Deleting

`delete_project_transcripts(cwd)` removes every folder holding a member transcript. It skips a folder that also holds non-members. `delete_transcript(session_id)` removes one transcript.

Both look up the affected path or paths via `queries`. Both remove the real files, tolerating one already gone. See [History store](History-Store.md). Both then delete just those rows from both `ledger.db` and `history.db`, the sessions' edited files included.

## `settings_store.py`

### Where settings live

It keeps the user's worktree folders and scratch folders in `settings.json` inside the data folder's `.ledger` folder, which is `api/.ledger/settings.json` (gitignored) by default. `LEDGER_SETTINGS_PATH` overrides the path. The test suite points it at a temp file. Only user folders are stored; `.claude/worktrees` is built in. <!-- docs-check: ignore -->

### Reading

`load_worktree_folders()` re-reads the file only when its mtime or size changes. A missing or unreadable file reads as no folders. It skips entries that fail `normalize_folder`, with a warning. `load_scratch_folders()` reads the `scratch_folders` key the same way, except that a missing key reads as `(".scratch",)`. A saved list, even an empty one, is used as saved, so a removed default stays removed. An unreadable file and each skipped stored value log a WARNING event that names the file or the setting and the reason, never the value or the full path (see the [settings events](Logging.md#settings-and-widget)).

The file also holds `widget_max_projects`, how many projects the widget's tooltip lists. `load_max_projects()` reads it. A missing or out-of-range value reads as 5.

The file also holds `widget_afk_minutes`, how long the widget's AFK switch stays on. `load_afk_minutes()` reads it. A missing or out-of-range value reads as 30.

An old `terminal_max_sessions` key, left by a version that ran portal sessions, is ignored on load and kept untouched on save, like any unknown key.

### Saving

The saves are `save_worktree_folders()`, `save_scratch_folders()`, `save_max_projects()`, and `save_afk_minutes()`. Each is a read-modify-write under a lock. It sets one key and keeps the others, unknown keys too. It writes through `json_file.write_json_atomic()`, a temp file that is then renamed over the old one. A save refuses, with `SettingsUnreadable`, when the file exists but is not a readable JSON object. Saving over it would erase every other key, whereas reading such a file only falls back to the defaults.

### Who reads it

The scanner, `paths.project_folder` and `history.correct_placement_rows` all read it. So `backup_history.py` follows the same list with no wiring of its own.

## `claude_sessions.py`

### What it does

It parses Claude Code's live session registry at `~/.claude/sessions/<pid>.json`, one file per process. It reads directly from disk on every call. Unlike projects and transcripts, it is not routed through `api/app/repositories/db/`. The Live views poll it every ~2s, and a snapshot refreshed only on demand would defeat that.

### What it returns

`load_sessions()` returns `ClaudeSession` dataclasses sorted by `updated_at` descending. It has its own module-level cache keyed by each file's mtime. Dead PIDs' files may linger, so entries are not guaranteed to reflect live processes.

### How it fills in fields

Each session's `project` comes from looking up its `session_id` in `claude_transcripts.load_transcripts()`. It reuses that transcript's `project`. It falls back to a `cwd`-derived guess for a brand-new session with nothing written to disk yet.

The same lookup replaces `started_at` with the transcript's earliest timestamp. The registry's `startedAt` is per process, so closing and reopening a session resets it. It stays only as the fallback until the transcript has a timestamped line.

## `api/app/domain/context/`

### What it is

It reads a live session's token usage straight from its transcript. It sits outside `api/app/repositories/db/` (SQLite), for the same reason `claude_sessions.py` does. The transcript is located from the registry's `cwd` and session ID. It falls back to one memoized `*/<session-id>.jsonl` glob.

### Its files

- `models.py` holds dataclasses.
- `parsing.py` turns transcript lines into turns.
- `tail.py` gets live context and latest activity from the file's tail.
- `detail.py` builds the full per-session detail.
- `attribution.py`, `breakdown.py` and `formatting.py` hold the rest.

### What "context" means

**Context** is the latest real main-thread assistant turn's `input + cache_read + cache_creation` tokens. "Real" means all of these:

- not `isSidechain`
- model not `<synthetic>`
- non-zero usage
- de-duplicated by `message.id`

### Live context

`live_context()` tail-reads backwards from EOF in a doubling window. It is memoized by `(path, size, mtime_ns)`. It returns a `LiveContext(size, growth, history)` or `None`, and never raises.

`format_context()` renders `394k ▲ +2.1k ▁▂▃…`. `humanise_tokens` formats the sizes. Growth uses a one-decimal `k`. The sparkline is made of block glyphs, scaled 0 to the window max.

The API's `live_snapshot.py` calls this function directly. So the Live list's `label` text comes straight from it.

### Detail and attribution

For the detail dialog or view, `load_detail()` fully parses the transcript on demand. It builds per-turn records plus `compact_boundary` compactions.

Growth attribution credits each turn's context delta to the first tool called in the previous turn, or "prompt / text". It counts since the latest compaction. `first-turn context + attributed growth == current context` holds exactly. It reads the main thread only; subagent transcripts are ignored.

### Breakdown

The same scan also collects the startup-content `attachment` entries. They are `instructions`, `skill_listing`, `agent_listing_delta` and `mcp_instructions_delta`. They are kept as events keyed by how many responses preceded them.

`build_breakdown()` turns them into `SessionDetail.breakdown`. It holds three things:

- Startup snapshots: memory files, skills, custom agents and MCP instructions, each itemised. They are estimated as `chars/4`. They are scaled down so they never exceed the segment's first response. <!-- docs-check: ignore -->
- Per response, the exact cumulative growth by tool since the segment start. A segment restarts at each compaction. The crediting rule is the same as the attribution.
- A remainder: system prompt, built-in tools and compaction summary.

So every response's rows sum to its exact context. Initial listings replace a category; later ones add. No removal has ever been seen in a real transcript.

A bad attachment drops the breakdown, as `None`, logged as the WARNING event `context.breakdown_failed` with the session ID in `session`. It never drops the detail.
