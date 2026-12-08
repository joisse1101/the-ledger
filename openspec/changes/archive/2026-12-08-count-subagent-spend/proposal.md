# Proposal

## Why

The ledger shows each Claude Code session on its own row. It cannot say which helpers a session started or what they cost. Two kinds of helper are invisible today.

**Subagents** are helpers a session starts with the Agent tool. Their transcripts are saved under `~/.claude/projects/<project>/<parent session id>/subagents/`, one folder below where the scanner looks. The 2026-09 `accurate-session-cost` change assumed they were kept in a temp folder and lost. That is no longer true: a check on one machine found 988 subagent transcripts across 163 sessions.

**Child sessions** are sessions a session starts by running `claude -p` from a shell command. Each child is a separate session with its own transcript, and nothing Claude Code writes links it back to its parent.

Both checks were run during exploration (see design.md, Context). Subagents can be read from files. Child sessions can be linked by a `SessionStart` hook that passes the session id down through an environment variable. Both are now possible, so the ledger can show a session's helpers and what they cost, nested under the session that started them.

## What Changes

- **Read subagent transcripts.** The scanner also reads `<session id>/subagents/agent-*.jsonl` and the `agent-*.meta.json` beside each one. It records each subagent's type, description, model, start and end times, nesting depth, the subagent that started it (when nested), and a cost estimated from its own usage.
- **Keep session cost counted once.** Claude Code's own `cost-state` total already includes subagent spend: its per-model token counts match the subagent files exactly. An exact session cost is unchanged. Subagent costs are shown as a breakdown of that total, never added on top.
- **Count subagents in estimates.** An estimated session cost (no `cost-state` line yet) adds its subagents' estimated costs. Until now it covered only the main thread.
- **Add a hook that links child sessions.** A new optional `SessionStart` hook:
  - hands the session's id to the commands it runs, through `CLAUDE_ENV_FILE`;
  - when a parent's id has been passed down to it, appends a parent-to-child link to a file owned by the ledger.

  The installer offers the hook as a new optional extra.
- **Keep links durable.** The links file is the record. Each session row also keeps its parent session id in `history.db`, so a link survives after the transcripts are pruned.
- **Keep ledger terminals unlinked.** Sessions started by the ledger's browser terminals drop the inherited parent id, so they are never linked by mistake to the session that started the ledger.
- **Show the tree in the dashboard.** The Sessions page gets a nested view (the "dropdown"): a session row expands to show its subagents and child sessions, each with its own cost, and children can have helpers of their own. The session detail lists the same. The visual design is still to be drawn on the pages canvas. The UI tasks wait on it.
- **Expose the tree through the API and MCP.** Session data gains the parent session id, the subagent list and the child session ids. The read-only MCP tools return them too.
- **Remove a deleted session's subagent files.** Deleting a session also removes its `<session id>/` folder of subagent and tool-result files.
- **Price the missing models.** Add `claude-haiku-5-5` and `claude-fable-5-2` to the pricing table, which subagent estimates rely on.

## Capabilities

### New Capabilities

- `session-lineage`: how the ledger finds a session's subagents and child sessions, links them to their parent, estimates each one's cost, and keeps those links durable.

### Modified Capabilities

- `web-dashboard`: the All sessions list gets a nested view of subagents and child sessions; estimated costs now include subagents; the session detail lists a session's subagents and child sessions; deleting a session also removes its subagent files.
- `mcp-server`: getting one session returns its parent, subagents and children; listed sessions carry their parent session id.
- `installer`: the installer offers the lineage hook as an optional extra.
- `transcript-history`: preserved rows keep each session's parent session id and subagent summaries.

## Impact

- **Backend:** `api/app/repositories/db/scanner.py` (subagent scan, pricing table), `snapshot.py`, `history.py` (new columns and a subagents table), `claude_transcripts.py` (delete), `api/app/schemas/sessions.py`, `api/app/services/session_service.py`, `api/app/mcp/tools.py`, and `api/app/terminal_host/sessions.py` (`PARENT_SESSION_MARKERS`).
- **Hooks:**
  - a new `hooks/ledgerScripts/Register-SessionLineage.ps1`;
  - registration in `hooks/Install-ClaudeHooks.ps1`, plus its uninstall;
  - a new extra in `Install-Ledger.ps1`.
- **Frontend:** `web/src/pages/SessionsPage.tsx`, `web/src/components/sessions/` and `web/src/api/`. The layout follows the coming design.
- **Docs:** wiki pages Data-Layer, History-Store, API-Routes, MCP-Server, Sessions-Page and Hooks.
- **Performance:**
  - The full scan reads about 1,000 more files. Memoizing on file size and modified time keeps refreshes cheap.
  - The hook adds one PowerShell start, roughly 0.3 s, to each session's startup.
- **No breaking API change.** The new fields are added alongside the existing ones.
