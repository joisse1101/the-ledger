# Design

## Context

See proposal.md for why. The user chose an MCP tool over a local script for saving. `log_checkpoint` already writes through MCP under three checks: a local caller, a live session, and the session named in the `X-Ledger-Session` header when it is sent. `Install-ClaudeHooks.ps1` and its uninstall script install each hook extra; `Install-Ledger.ps1` lists the extras.

From the Claude Code docs, checked on 2026-12-24: a skill file supports `${CLAUDE_SESSION_ID}` and `$ARGUMENTS`; `disable-model-invocation: true` keeps Claude from starting it; a command typed during a turn waits for the turn to end. The docs do not say that a custom skill waits like a built-in command, so a task checks it.

Shared names between backend, skill and page are fixed by `api/tests` (the marker line, the tool name).

Design files: `followups-command-default-desktop.dc.html`, its `-mobile` version, and frames 19, 20, 30 and 31 of `FlagIssue.dc.html`.

## Goals / Non-Goals

**Goals:** a handover written by the session that did the work, kept even when the Ledger is off.

**Non-Goals:** connecting the MCP server for the user, handing over a session on another PC, a handover started by Claude.

## Decisions

### D1. A skill file
`hooks/ledgerSkills/handover/SKILL.md` is copied to `~/.claude/skills/handover/SKILL.md`. It holds a line that marks it as the Ledger's, which the installer looks for before it overwrites or removes the file. Alternative: a file in `commands/`. Rejected, because the docs confirm the session id only for skills.

A skill of the user's own is reported as skipped, not as failed, so a `-Yes` run still succeeds. The file goes to `.claude` in the user profile, like every other extra.

### D2. File first, then the tool
The skill tells the session to find the folder under `~/.claude/projects/` that holds `${CLAUDE_SESSION_ID}.jsonl`, write `memory/handover-<slug>-<first 8 of the id>.md` there, and call `save_handover` with the file's name. When the call fails or the tool is missing, the file is already there. A second `/handover` finds its own file by the id in the name.

The tool takes a name, not the text, so what is stored is what was written, and a long note is not sent twice.

### D3. What the tool may read
The server takes the folder from the session's own transcript path, never from the caller. It accepts a bare name that matches `handover-*.md`, resolves it, and checks that the result is still inside that folder, so a link cannot lead out. The limit is the existing 8,000 characters. The three checks of `log_checkpoint` move to one shared function.

### D4. The baseline after the turn
`handovers` gets `source TEXT NOT NULL DEFAULT 'ledger' CHECK (source IN ('ledger', 'session'))`. A handover with source `session` is saved with no message count. `reconcile` fills the count at the first refresh where the session no longer runs a turn, or is gone, and only then compares it. Until then it cannot be picked up by its own session; a prompt or a hand link still works.

The data-model review found nothing in the schema; one sentence of the docs was corrected. `POST /api/sessions/{id}/handover` keeps saving as `ledger`, with its count at once: it is the page's route, not the session's.

Alternative: ignore messages for a fixed time. Rejected, because a turn can take minutes after the save.

The server does not write the memory index; the skill does, as part of the file step. A memory folder that is itself a link is refused, because the server cannot tell where it leads. When the session's folder changed since, Continue finds the file by its name.

Checking on mock data showed that a later message was noticed only after the next rescan, up to ten minutes later. For an open session with a Waiting handover the count now comes from its transcript file, read only when the file changed.

### D5. How the page knows the command is there
`GET /api/meta` says whether the marked file is installed. Only the page on the PC uses it. The dialog cannot know whether a session is connected to MCP; the command itself says so when it is not.

### Differences from the design
- An open session keeps "Review estimate…" as the second choice; frame 19 draws only the command.
- From a message or checkpoint the dialog adds that the command carries only the note.
- The file name ends with the first 8 characters of the session id, so a session finds its own file again.
- The row of the new follow-up has no "seen" time.

### Not checked
- Whether Claude Code holds a custom skill typed during a turn until the turn ends. The docs say it for commands in general.
- The command in a real Claude Code session, reconnecting with `/mcp` included. It was walked through with a script on mock data: Ledger stopped, saved, saved again, the turn ended, a later message.

## Risks / Trade-offs

- [The user sends another message before the Ledger saw the session idle] → that pickup is missed and the follow-up stays Waiting. The user can link the session or mark it done.
- [The session is not connected to the Ledger's MCP server] → the file is kept and the reply says what to do.
- [A second tool that writes widens the MCP endpoint] → it adds only the caller's own handover, on this PC, and deletes nothing.
- [Two copies of the Ledger, installed and checkout, are both connected] → the skill uses the tool of the server that is connected; with two it asks the user which one.
