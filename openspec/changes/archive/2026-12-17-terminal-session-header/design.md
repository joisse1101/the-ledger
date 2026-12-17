# Design

## Context

This change gives the session page the context the design shows (model, worktree, folder, branch, start time) and makes the quick replies and the phone strip match the design. See proposal.md for why.

What the code does today, checked in the files named:

- `api/app/terminal_host/sessions.py`: `Session.record()` and `Session.status_frame()` carry no model and no worktree. `_on_init` reads only `slash_commands`, `permissionMode` and `session_id` from the init message data.
- The backend builds the start mapping (`target_id`, `path`, `guard_root`, `label`) in `terminal_service._start_in`; the host parses it in `server._parse_target` into `SessionTarget`. The start target already knows its kind (`project` or `worktree`).
- `list_all_sessions` spreads the host record into each portal row, and `session_row_json` passes the row fields through, so a new record field reaches the list route without a route change.
- `web/src/components/terminals/MessageBox.tsx` draws the quick-reply row only when `narrow` is true, and disables the chips with the box.
- `SessionStrip.tsx` fits as many chips as the measured width allows. The design draws a fixed two.

Known from the SDK (verified by the planning brief in claude-agent-sdk 0.2.190): the init message data has `model`, and `AssistantMessage.model` names the model on every reply. Unchecked: whether the CLI's initialize answer (`get_server_info`, read before the first turn) also holds the model. The first task checks this against a real session.

## Goals / Non-Goals

**Goals:** carry model and worktree from the SDK and the start target to the page; draw the header of the three board sizes; make the strip and quick replies match the design.

**Non-Goals:** the Ended and Crashed header text and the status words (`terminal-session-end-resume`); the list-row model tag (`terminal-list-tags-and-legend`); the layout shell and the wide-screen back link (`terminal-layout-shell`); the mode picker names (`terminal-session-start-limit`); tabs and task bar.

## Decisions

### The host reads the model from init and from every reply

`Session` gets a `model` field. It is set from the init message's `model` and from `AssistantMessage.model`, and a `status` frame is broadcast only when the value changes, so a long conversation does not send a frame per reply. Before either, the model is null and the page shows nothing for it (no placeholder).

Alternative: read it once from the first init message. Rejected because the model can change during a session and `AssistantMessage.model` costs one comparison. FlowTerminal says a change has no event of its own and "the page records its own change"; the reply's model name covers that case without page-side state.

### The worktree name is decided by the backend at start, not by the host

The backend knows the start target's kind and the user's configured worktree folders; the host does not. `_start_in` adds `worktree` (a name or null) to the start mapping, derived with `parse_worktree` on the target path, falling back to the last path part when the target kind is `worktree`. `SessionTarget` gets an optional `worktree` field, parsed in `_parse_target`. The record and the status frame carry it. This needs no new git call, as decided in the brief.

For a resume, the target is built from the recorded folder (`resume_session`) with the containing target's kind, so a session resumed inside a worktree keeps its worktree name.

Alternative: send a boolean flag and let the page derive the name from `cwd`. Rejected because the page does not know the configured worktree folders, and the Worktree chip must name the worktree.

Compatibility: the field is additive. A host started before this change ignores `worktree` in the mapping and sends neither new field; the page treats a missing field as unknown. `HOST_PROTOCOL` is not bumped, following the `trace_id` precedent in `core/terminal_host.py`.

### The page reads the new fields from the socket first, then from the list row

`parseTerminalFrame` reads `model` and `worktree` from the `status` frame (text or null; missing is null). `useTerminalSession`'s `SessionInfo` gains both. The header uses the socket value when present and the list row's value otherwise, so the header is filled before the socket opens, exactly as `mode` already is.

### The model is shown by a small lookup, with the raw id as fallback

The SDK sends a model id such as `claude-opus-4-5`; the design shows "Opus 5.5". A pure function in `web/src/lib/modelName.ts` maps the family and version out of an id by pattern and returns the id unchanged when it does not match. Nothing is guessed: an id the pattern does not know is shown as received. This keeps the backend sending the raw id (one source of truth) and the readable name a display matter.

Alternative: ship a table of full ids. Rejected because new ids would show raw until the table is updated; the pattern covers a new minor version.

### The header is one component with a wide and a phone form

`SessionHeader` replaces the inline header in `TerminalViewPage.tsx`. Wide screens show the name, the line `branch · Running on the PC · started HH:MM`, the two chips and the path (Terminals.dc.html and SessionTablet.dc.html, the header block). The phone shows the back arrow, name, `worktree · model`, the info button and the switch button (TerminalPhone.dc.html, `shead`). The "Session details" sheet reuses the sheet pattern of `SessionSheet`. The branch comes from live data (`git_branch`) as today.

The existing requirement header "The phone session header shows branch and mode and a switch button" keeps its old title because OpenSpec modifies by exact title; its text is rewritten. A later archive or rename can retitle it.

### The strip shows two chips

TerminalPhone.dc.html sets `STRIP_SLOTS = 2`: the first two sessions, and when the open session is not among them it replaces the second. `SessionStrip` drops its width measurement (`useStripWidth`, `pickVisible`, the size constants) for this rule, so the strip is simpler and never scrolls. The order is the existing status order (needs you first). The "…" chip keeps its name "N more terminals. Open the terminals list". Because the design draws the strip even for one session, but a lone chip adds nothing, the strip stays hidden for a single session (existing behaviour, kept).

### Quick replies depend on state, not on size

`MessageBox` takes a `showQuickReplies` flag instead of `narrow`; the page passes `session.state === "idle"`. When the flag is false the row is not drawn (the design hides it; it does not grey it out). The phone, tablet and desktop boards all draw `showQuick` from the Idle state. While a background task is viewed the row is also hidden in the design; that case belongs to `terminal-tasks-view`, which will extend the flag.

## Departures from the design

- Folder path: the design shows `~\Documents\...`. The page does not know the home folder, so it shows the path as the host recorded it. Whether to abbreviate is left for review.
- Issue 144 says the Worktree chip says "Project folder" when there is none; the design says the same, so no difference there. The issue also does not mention the info button or the Session details sheet; they follow TerminalPhone.dc.html.
- The desktop board puts the mode picker in the header region; here the mode picker stays in the dock until `terminal-session-start-limit` renames its options.

## Risks / Trade-offs

- The model may be absent from the early messages in a real session → the first task verifies it; the fallback is to show no model until the first reply, which the spec already allows.
- The worktree name for a resumed subfolder session may differ from the folder name a user expects → the name comes from `parse_worktree` on the path, so it is the worktree folder, not the subfolder.
- Replacing the measured strip with two fixed chips hides sessions a wide phone could show → chosen to match the design; the "…" chip opens the full list.
- Quick replies hidden outside Idle: a user who relied on the disabled chips seeing them loses the row while Claude works → this is what the design and issue ask.

## Open Questions

None that change the specs. Whether to abbreviate the home folder in the path can be decided at review.
