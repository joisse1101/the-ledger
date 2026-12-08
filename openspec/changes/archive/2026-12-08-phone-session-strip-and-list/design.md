# Design

## Context

The conversation view (`TerminalViewPage`) already reads `useTerminals` (3 s poll) and `useLive` (auto poll), and finds a session's live data by its Claude session id. The terminals list route returns portal rows (which already hold `permission_mode` on the host's session record) and terminal rows (live or recently ended). The backend has no git diff code, and `LiveSession` in `types.ts` lacks the `git_branch` the server already sends. The boards are in the canvas "The Ledger Pages" (`SessionPhone`, `SessionsListPhone`, `FlowTerminalSdk`); copies sit in the git-ignored `.scratch/boards/`. See proposal.md for scope.

## Goals / Non-Goals

**Goals:**
- Match the three boards at phone width, reusing the polls the pages already run.
- Keep every status readable without colour (shape plus word).

**Non-Goals:**
- No diff route and no Changes tab; the counts are a summary only.
- No new poll, no WebSocket for the list, no tablet or desktop variant of the strip.

## Decisions

**One derived row per session, built in the browser.** A pure helper (`lib/terminalRows.ts`) joins each terminals row to its live item and returns `{ id, name, status, activity, age, branch, mode, onPc, changes }`. The strip, the sheet and the list cards all render from it, so they cannot disagree. Status is `needs-you` when the live item has a pending decision, `working` when its status is busy, `idle` when it is live and not busy, and `ended` for exited rows. Alternative: a server-side status field. Rejected because the live list already carries the facts and the join is a few lines.

**Last activity from the Live list.** `last_message` and `updated_at` give the text and age. With no live match the row shows the start or end time. Alternative considered: a new field on list rows (rejected: payload change for data already polled).

**Counts from a cached `git diff --shortstat` in the service layer.** A small helper in `infra/` runs `git diff HEAD --shortstat` in a folder; the terminal service caches the result per folder for 15 s and returns it on each row as `changes: { files, added, removed } | null`. A failure or a non-git folder gives `null`, never an error. The list poll stays cheap because git runs at most once per folder per 15 s. Alternative: counting from the transcript's edit tool calls (rejected: it would disagree with git). `git diff HEAD` covers staged and unstaged edits; untracked files are not counted, and the legend says "lines added and removed".

**Mode in the row.** Portal rows already carry `permission_mode` from the host; the type gains the field. Terminal rows have no mode and show no mode icon.

**The strip fits by measurement, not scrolling.** The strip measures its width (`ResizeObserver`) and renders as many chips as fit, putting the rest behind the "…" chip, whose name states the hidden count. Ordering: sessions that need the user first, then working, then idle, the current one always shown. Alternative: CSS-only clipping (rejected: it cannot give a correct hidden count).

**The sheet is a modal dialog.** It reuses the pattern of the existing dialogs (`role="dialog"`, focus into the sheet, Escape and the scrim close it). The new-session sheet on the list is the existing start form moved into the same sheet shell, not a second form.

**Quick replies reuse the message box.** `MessageBox` already exposes the slash chip; it gains a `quickReplies` row that calls its own "set text" path, so chips fill and never send.

**Checking against the boards.** The boards cannot be opened in the browser pane without a claude.ai sign-in, so the checks use `.scratch/boards/*.dc.html` rendered locally and the built app run against a mock API under `.scratch/` (`BACKEND_PORT`), compared at 390 x 844 with `playwright-cli` or the built-in browser. Mock data only, never real sessions.

## Risks / Trade-offs

- [`git diff` is slow on a huge repo] → 15 s cache, a 5 s timeout per call, and `null` on timeout.
- [The strip's measured chip count flickers on resize] → measure with `ResizeObserver` and only re-render when the count changes.
- [A board's `.dc.html` may not render outside the canvas runtime] → fall back to screenshots the user exports, or compare against the board's markup and tokens.
- [Status from Live data lags the 3 s list poll] → both are polled; a chip may show the older state for a few seconds, acceptable for a glance indicator.
