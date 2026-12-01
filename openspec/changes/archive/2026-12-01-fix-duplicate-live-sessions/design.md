# Design

## Context

Claude Code keeps one registry file per running process in `~/.claude/sessions/<pid>.json`. `claude_sessions.load_sessions()` returns one entry per file, and nothing above it merges entries by session id. `LiveSnapshot` builds the `/api/live` items from that list and also keys `_cwds` and the session memory's `SeenSession` records by session id, so a second entry silently overwrites the first there. On the web side, `ListTable` and `ListCards` use the session id as the React row key. React (the page's UI library) cannot reconcile two rows with one key, so each re-sort can leave stale copies behind. See proposal.md for how a session ends up in two processes.

`link_live_to_terminals` matches a Live item to a continued or resumed portal session through the item's one `pid`: it walks that process's ancestors looking for a portal child process. Only the portal process has such an ancestor, so the merged item must still let the link see that process.

## Goals / Non-Goals

**Goals:**

- One Live item per session id, from one place in the backend that every consumer reads.
- Keep the terminal link working when only one of the processes is a portal one.
- A frontend guard so a repeated id can never multiply rows.
- A warning before Continue in a folder that already has a live session.

**Non-Goals:**

- Stopping two processes from running one session. Claude Code allows it, and Resume already lets the user do it on purpose.
- Removing registry files of dead processes. Nothing showed a stale file here, and the registry is Claude Code's.
- Knowing exactly which session `claude --continue` will open. Only Claude Code knows that.

## Decisions

### Merge in `LiveSnapshot`, not in `claude_sessions`

The merge happens in `LiveSnapshot._ensure_fresh`, right after `load_sessions()`. `claude_sessions` stays a faithful one-entry-per-file reader, which `is_live_now` and the tests rely on. All `/api/live` consumers, plus `_cwds` and the session memory, already read through the snapshot, so one merge fixes them all. Merging inside `load_sessions()` was the alternative, but it would hide the per-process data the link needs.

### Keep the newest entry and add `pids`

For each session id, the entry with the latest `updated_at` wins (ties go to the later `started_at`, then the higher pid, so the choice is stable). The item keeps `pid` as the winner's process id and gains `pids`: every process id for that session, the winner first. `pid` stays so no existing client breaks. Showing two rows was rejected because pending prompts and auto-approve are already per session id, so two rows would share them anyway.

### Link through any of the item's processes

`link_live_to_terminals` reads `item.get("pids")`, falling back to `[item["pid"]]`, and links the item when any of those processes descends from a running portal session. An exact session-id match still wins first. `terminal_service.link_terminals` decides whether it needs the process tree from these same ids, so it needs no other change.

### Dedupe again in `useLive` with `select`

`useLive` gets a React Query `select` that keeps the first item for each session id. The server already sends items newest-updated first, so the first is the right one. This is a guard: with the backend fix it changes nothing. Doing it in `select` means every reader of the Live cache (the list, the page's prompt watcher, the session panel) sees the same data. Doing it in `LiveList` alone would leave the others exposed.

### Continue warning from a server flag on each target

The client never sees a session's folder (`cwd_for` is "never sent to clients"), so the server answers the question. Each `/api/terminals/targets` item gains `has_live_session`: true when some live session's folder equals the target's folder. Folders are compared after `os.path.normcase(os.path.normpath(...))`, so case and slash differences on Windows do not matter. When the user starts in Continue mode on a target with that flag, `TerminalsPage` opens `ConfirmDialog` with a warning like Resume's, and sends the start request only after the user confirms.

The flag is a stand-in for "the session Continue would open is running". A live session in the same folder is almost always the newest one there, which is the one Continue opens. A warning that occasionally shows when it is not needed is cheaper than a missed one. Adding a refusal on the server was rejected: the user may mean to do it, as with Resume.

The targets list is cached on the client, so the flag can be a few seconds old. The dialog is a warning, not a lock, so a stale flag only means one missed or extra warning.

## Risks / Trade-offs

- [The newest process is not always the one the user cares about] → Both process ids stay visible in the Process ID column, and the terminal link uses all of them.
- [`has_live_session` reads the Live snapshot on every targets request] → The snapshot is cached for about a second and coalesced, so the cost is one dictionary scan.
- [A case-only folder difference on a case-sensitive file system] → The app runs on Windows only, where `normcase` is right.

## Migration Plan

No data migration. `pids` and `has_live_session` are added fields, so an old open browser tab keeps working until it reloads. Rolling back means reverting the change.
