# Design

## Context

The Live list and the widget read one backend snapshot (`LiveSnapshot` in `api/app/domain/live_snapshot.py`), which calls `load_sessions()` in `api/app/repositories/claude_sessions.py`. That function lists every `*.json` file in Claude Code's registry folder (`~/.claude/sessions/`) and parses each one. It never checks that the file's process is running, and it never merges files that share a `sessionId`. The parsed record has no `spare` field. See proposal.md for why this matters.

What the registry showed on 2026-12-01: two `interactive` files with the same `sessionId` (an old and a new process on one resumed conversation), one `kind: "bg"` file for a real idle conversation, and one `kind: "bg"` file with `"spare": true`. `live_snapshot.py:148` already sends `kind` to clients, and the web Live list already has a low-priority Kind column. The widget's `LiveSession` type (`widget/src/shared/types.ts`) omits `kind`.

Layering (`api/CLAUDE.md`): repositories and domain must not import `infra`. A process-liveness check wraps the OS, so it lives in `infra` (`pid_is_alive` in `api/app/infra/terminal_host_client.py`) and has to be handed in from above.

## Goals / Non-Goals

**Goals:**
- One backend place decides which registry files count as live sessions, so the Live list, the widget and `is_live_now` cannot disagree.
- Keep the polling path cheap: no new background thread and no new request.

**Non-Goals:**
- Ending any process. A duplicate, an orphan or a background session keeps running; only the dashboard's view of it changes.
- Any change to how dashboard terminals end.
- Reading `procStart` to detect a reused process ID (see Risks).

## Decisions

**Filter in `load_sessions`, with the liveness check passed in.** `load_sessions` gains an optional `is_running: Callable[[int], bool]` and applies it after the mtime cache, so a cached parse is still checked on every call. `deps.py` wires `pid_is_alive` into `LiveSnapshot`, which hands it down; the repository stays free of OS code and tests pass a fake. The alternative, filtering in `LiveSnapshot._ensure_fresh`, would leave `is_live_now` (which calls the loader directly) with a different answer from the list.

**Drop dead files before merging.** The order is: parse, drop files whose process is not running, drop `spare`, then merge by `sessionId`. Merging first could pick a dead process as the survivor.

**Merge key and winner.** Rows merge on `sessionId`; the winner is the file with the greatest `updatedAt`, falling back to `startedAt` and then the higher pid. A tie rule is needed because both files can carry equal timestamps. The alternative, preferring `busy` over `idle`, adds nothing: a busy process is almost always the newest.

**`spare` is parsed as a boolean, default false.** A missing field means not a spare. The parser reads it from the registry file the way it reads `kind`.

**Pill carries the registry's `kind` value `bg`.** A pill appears only for `kind === "bg"`; any other or unknown kind shows none, so a future kind value can't produce a wrong label. The widget gains `kind: string` on `LiveSession` and renders `<span class="kind-pill">bg</span>` after the branch inside the name span. On tinted rows it takes `color: inherit` with reduced opacity, as `.branch` does. The web list renders the same pill beside the project name through the existing badge styling, so it shows on cards too, where the Kind column is hidden. The pill text is an exact copy of the spec's, with the same hover title in both places.

## Risks / Trade-offs

- [A reused process ID keeps a dead file alive] → Windows can reuse a pid, so a stale file could look alive. Accepted: Claude Code removes its file on a clean exit, so this only follows a crash, and the cost is one extra row. The registry's `procStart` would close it; it can be added later without changing the specs.
- [Liveness check on every refresh] → One `OpenProcess` call per registry file, a handful at most, inside the existing snapshot TTL.
- [Orphans stay running] → The merged row hides the older process of a duplicate, and an orphan with no window keeps running unseen. Deliberately out of scope; the user can end it themselves.
- [`pid_is_alive` is Windows-only] → It is already the project's only liveness helper, and the Ledger targets Windows. The injected callable keeps tests free of it.
