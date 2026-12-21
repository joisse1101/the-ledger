# Proposal

## Why

The browser terminal can only start a brand-new Claude Code session in a project or an existing worktree. In a terminal the user also creates a worktree (the `worktree` command), then runs `claude --continue` or `claude --resume` in it. None of that is possible in the browser, and a session the user started in their own terminal cannot be picked up from the portal at all. The Terminals page is also blind to sessions that ended: only portal sessions stay listed after they exit.

## What Changes

- The start form on the Terminals page gets three controls: Project, Worktree (the existing worktrees, plus "+ new…") and Mode (New, Continue, Resume).
- Continue runs `claude --continue` in the chosen folder. Resume runs `claude --resume` there, and Claude's own session picker appears in the browser terminal.
- A new "create worktree" action mirrors the user's `worktree` script: from a name and a type the server runs `git worktree add <repo root>\.trees\<name> -b <type>/<name>` on the project's repo root, then starts the session in it. The browser never sends a path.
- The Terminals page list now shows every live session, including ones started in the user's own terminal, not only portal sessions.
- Any session that ends stays listed as "Exited" for at least ten minutes, as portal sessions do today. The backend remembers sessions it has seen live, in memory only, and has no exit code for those that were not portal sessions.
- A Resume button on an exited row, and on a running terminal-started row, starts a portal session with `claude --resume <id>` in the folder (or worktree) that session started in. When the original is still running, the page warns that both would write to the same session and asks the user to confirm.
- **BREAKING (behavior):** a live session started in the user's own terminal now gets a terminal-related action (Resume). The rule that it has no terminal button is removed.
- Portal sessions started with Continue or Resume keep the guard that refuses tool calls outside the project. These two modes cannot take `--session-id`, so how the portal links a terminal to its Live entry is re-checked first (a spike, with a fallback of matching by folder).

## Capabilities

### New Capabilities

None. All behavior belongs to the existing browser terminal capability.

### Modified Capabilities

- `browser-terminal`: start targets gain a worktree-create action and a start mode; the session list covers all live and recently ended sessions; resume is added; the Live-list terminal-button rule changes.

## Impact

- Backend (`api/`): `terminal_service.py`, `terminal_target_service.py`, `routers/terminals.py`, `schemas/terminals.py`, `terminal_host/sessions.py` (argv per mode), `routers/live.py`, a new in-memory ended-session memory, and an `infra` wrapper for `git worktree add`.
- Frontend (`web/`): `TerminalsPage.tsx`, `LiveControl.tsx`, `api/queries.ts`, `api/types.ts`.
- Docs: `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/API-Routes.md`, `wiki/User-Guide/Terminals.md`, and the `browser-terminal` spec.
- Runs `git` on the PC, so `git` must be on `PATH`. No new Python or npm dependencies are expected.
