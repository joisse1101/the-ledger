# Design

## Context

See proposal.md (Why) for the motivation. The facts below were checked on one Windows machine on 2026-12-08, during exploration. They shape every decision that follows.

Subagent transcripts live at `~/.claude/projects/<project>/<session id>/subagents/agent-<agent id>.jsonl`. Every line carries the parent's `sessionId`, the subagent's `agentId` and `isSidechain: true`. Beside each transcript sits `agent-<agent id>.meta.json`, which holds `agentType`, `description`, `model`, `toolUseId` (the Agent tool call that started it), `spawnDepth` and `finished`. A subagent file has no `cost-state` line. The session folder also holds a `tool-results/` folder, which this change ignores. Today the scanner globs `*/*.jsonl` (`api/app/repositories/db/scanner.py`), so it never sees these files.

Claude Code's `cost-state` line already counts subagents. In 3 of 4 recent sessions checked, its per-model `modelUsage` output tokens for the subagents' model equalled the subagent files' sum exactly. The fourth session had been resumed, and its last `cost-state` covered only the latest run. That is an existing limit of `cost-state`, not something this change introduces.

Nothing on disk links a `claude -p` child to its parent. Three ways to make that link were tried:

| Approach | Result |
|---|---|
| Walk the Windows parent-process chain from the child's hook to a PID listed in `~/.claude/sessions/` | Failed. Git Bash breaks the chain at an `sh.exe`. |
| Read the child's transcript or Claude Code's environment variables | Failed. The transcript never names the parent. `CLAUDE_CODE_SESSION_ID` is replaced by the child's own id. `CLAUDE_CODE_CHILD_SESSION=1` is set for every hook. |
| The parent's `SessionStart` hook appends `export LEDGER_PARENT_SESSION=<id>` to `CLAUDE_ENV_FILE`, and the child's hook reads the variable | Worked two levels deep, through both the Bash tool and the PowerShell tool. Claude Code applies the bash-style env file to PowerShell tool commands too. |

Headless sessions record `entrypoint: "sdk-cli"` on their transcript lines.

Two constraints from the codebase apply:

- The MCP tools only read, per the mcp-server spec, so the hook cannot write links through MCP.
- Optional hooks are offered one at a time by `Install-Ledger.ps1` (`-RelayHook ask|yes|no`) and point at the stable copy when one exists.

## Goals / Non-Goals

**Goals:**

- One scan pass finds sessions, subagents and links. The tree is served from SQLite with no extra transcript reads at request time.
- The hook adds no network call and never blocks a session start.

**Non-Goals:**

- Live subagent progress in the Live list or the widget.
- Fixing `cost-state` undercounting on resumed sessions.
- Links for sessions that started before the hook was installed. Their parents are not recoverable.
- Agent-team teammates. Where their transcripts live is unverified, so they are left for a later change.

## Decisions

### Subagents come from files, not from a hook

The scanner also globs `*/*/subagents/agent-*.jsonl`. It reads each transcript in one pass and the `meta.json` beside it. A hook on `SubagentStart` and `SubagentStop` was considered and rejected, because the files already hold everything, including subagents from before any install. The files approach also works when the ledger is down.

Each subagent file is scanned by the same per-line routine as a main transcript: de-duplicated by `message.id`, priced with `_message_cost`, timestamps folded into a min and max. Results are memoized per file by `(size, mtime_ns)`, so a refresh re-reads only subagent files that changed. That keeps the roughly 1,000 extra files cheap after the first scan.

### Nested subagents are placed by their starting tool call

While scanning any transcript of a session (main or subagent), the scanner collects the ids of its `Agent` tool-use blocks. A subagent's parent subagent is the subagent whose file holds the `tool_use` id named in its `meta.json`. If the main transcript holds that id, or no transcript does, the subagent sits directly under the session. `spawnDepth` is kept only as a display hint. It is not used to place the subagent, because it does not say which sibling is the parent.

### Session cost: exact stays, estimate adds subagents

`cost_source == "exact"` keeps `cost-state`. With `"estimated"`, the session cost becomes the main-thread estimate plus the sum of its subagents' estimates, and unpriced models are merged from both. Each subagent's cost is always an estimate.

Two alternatives were rejected. Adding subagent estimates to an exact cost would double count it. Splitting `cost-state`'s per-model `costUSD` across subagents would only work when a subagent uses a model the main thread does not, so the result would be inconsistent between sessions.

### Price the two missing models

`claude-haiku-5-5` and `claude-fable-5-2` are unpriced today, and together they appear in about 1,900 turns. Their per-token prices are added to `_MODEL_PRICING`, taken from the `claude-api` reference at implementation time. Prices are not guessed.

### One hook script does both jobs

`hooks/ledgerScripts/Register-SessionLineage.ps1` is registered for `SessionStart`, with no matcher, so it runs on startup, resume, clear and compact. It does two things:

- **Passes the id down.** When `CLAUDE_ENV_FILE` is set, it appends `export LEDGER_PARENT_SESSION=<session_id from stdin>`.
- **Records a link.** When the inherited `$env:LEDGER_PARENT_SESSION` is non-empty, well-formed and differs from its own `session_id`, it appends one JSON line `{"child", "parent", "at", "source"}` to the links file.

The script wraps everything in `try`, prints nothing, and exits 0. Claude Code reads hook output, so silence keeps a session start unchanged.

A hook that POSTs to the backend, like `Relay-PermissionRequest.ps1`, was rejected: the link would be lost whenever the ledger is down. Routing through MCP was rejected because the MCP tools only read.

### Links file lives in the history folder of the copy the installer targets

The file is `<data_dir.history_dir()>/session-links.jsonl`. `history_dir` is the durable folder that `history.db` already uses, and nothing in the app deletes it. The installer bakes this path into the hook command (`-LinksFile`), the same way the relay hook gets `-Port`, so a stable copy's path is used whenever one is installed.

Appends are single short lines from separate processes. The reader skips any malformed line and de-duplicates by `(child, parent)`. When one child has several parents recorded, the earliest record wins.

### Lineage is stored in SQLite and preserved in history

The data model gets two additions:

- **A parent column.** `transcripts` gains `parent_session_id`, filled from the links file on every refresh and upserted into `history.db`.
- **A subagents table.** A new `subagents` table (`session_id`, `agent_id`, `parent_agent_id`, `agent_type`, `description`, `model`, `started_at`, `updated_at`, `message_count`, `cost`, `unpriced_models`, `depth`) exists in both `ledger.db` and `history.db`, through `_ensure_history_schema()`.

Live scan wins on merge, as with transcripts. The cycle guard drops any link whose parent chain reaches the child. A parent that is missing from both stores is treated as no parent.

### API shape

The existing endpoints gain fields:

- **The session list** gains `parent_session_id`, `subagent_count` and `child_count` on each row, so the list can show an expand control without extra calls. It leaves out every session whose parent exists in either store, so the total match count and paging count only top-level sessions and orphans.
- **`GET /api/sessions/{id}`** gains `subagents`, as a tree, `children`, as session summaries, `parent`, and `total_with_children`. Its recap also gains `version`, because the session card now shows the CLI version and the list no longer does. The recap already returns `first_prompt` (`recap_json` in `api/app/schemas/sessions.py`), so the card's First prompt needs no new backend code, only a test that keeps it there.

A new endpoint serves the expand action: `GET /api/sessions/{id}/helpers` returns the subagents and the child session summaries from SQLite only, so expanding a row never re-parses a transcript. The total with children is a recursive query over `parent_session_id`. The MCP `get_session` tool and `list_sessions` tool reuse the same schema helpers (`api/app/schemas/sessions.py`).

### Ledger terminals drop the inherited id

`LEDGER_PARENT_SESSION` is added to `PARENT_SESSION_MARKERS` in `api/app/terminal_host/sessions.py`. That set already strips the other inherited Claude markers for the same reason.

### Delete removes the session folder

`delete_transcript` also removes `<project folder>/<session id>/` with `shutil.rmtree(ignore_errors=True)`, together with the session's `subagents` rows in both stores. Link lines in the links file are left in place. A link whose parent no longer exists is treated as no parent, so the session's children become orphans and are shown in top-level rows.

### UI follows the Manage Sessions design

The layout comes from the Manage Sessions boards on the Ledger Pages canvas. The behavior is fixed in the web-dashboard delta.

Child sessions nest only under their parent and have no top-level row, because a second row for the same session made the list harder to scan and invited counting it twice. An orphan (a child whose parent is in neither store) gets a top-level row, so no session ever disappears from the list.

A row's Cost is always the session's own figure, so the column never mixes two kinds of number. Expanding a session adds helper rows to the same table instead of a nested panel, so each helper's figures line up under the existing columns: cost under Cost, model under Model, and start time under Updated. The "Total with children" row appears only when the session has child sessions, because with subagents alone it would repeat the session's own cost. Nested subagents always show once the session is open, while child sessions fold, because a child is a full session with its own helpers and can be large.

The list's columns are Project, Title, Updated, Messages, Cost, Context, Model, Branch, Worktree, Status and Actions. Session ID, Started and CLI version move to the session card, which frees width for Title, the widest column, wrapping to two lines.

The session card shows First prompt and Last message, each cut to three lines with the full text in a tooltip. Its stats are grouped as When, Size and Cost, with Total with children as the Cost headline when there are children. Helpers are folded by default, so the card stays short for sessions with many subagents. A child's card has a "Started by" link to its parent.

## Risks / Trade-offs

- [Claude Code changes the `subagents/` layout or the `meta.json` fields] → The scanner treats every field as optional. With no `meta.json`, a subagent falls back to the model from its own turns and an unknown type, and the session row is never affected.
- [`CLAUDE_ENV_FILE` handoff is undocumented behavior] → A test in the hook tests covers the env-file line. Wiki Hooks notes the dependency. If the handoff breaks, links stop being recorded, but nothing breaks.
- [A `claude` started from a terminal opened by a Claude session's shell would link to that session] → This is correct: that session did start it, so it is not a false link.
- [The hook adds one PowerShell start (~0.3 s) per session start] → The installer states it up front, and the hook stays optional.
- [The first scan after the upgrade reads about 1 GB more] → It is a one-time cost. Later refreshes are memoized per file.
- [Subagent estimates for unpriced models read low] → They are marked as estimates, and the unpriced model is named, as for sessions.

## Migration Plan

- **Schema.** On startup, `ledger.db` is rebuilt as today, so the new table and column appear automatically. `history.db` gains the column and table through `_ensure_history_schema()`'s additive `ALTER` and `CREATE IF NOT EXISTS`. Existing rows get NULL parents and no subagents until the next scan backfills subagents from disk.
- **Hook.** The hook is opt-in through `Install-Ledger.ps1 -LineageHook ask|yes|no` and `Install-ClaudeHooks.ps1 -IncludeLineage`. Uninstall removes the hook entry and leaves the links file in place.
- **Rollback.** An older version ignores the extra column, the extra table and the links file.

## Open Questions

- **Search or filter matching only a child.** When a search or filter matches a child session but not its parent, should the list show the parent, already expanded, or show the child as its own top-level row? Until decided, the list query applies search and filters to top-level rows only.
- **Orphaned children.** Should an orphan carry a mark saying its parent was deleted, or look like any other top-level session? The spec only requires that it is shown.
- **Version filter.** The CLI version moved from the list to the card. Should the Version filter stay in the filter bar? The spec keeps it until this is decided.
- **Live list nesting.** Does the Live list also show nesting? This stays deferred. It touches only the Live list's layout and is not required by this change's specs.
