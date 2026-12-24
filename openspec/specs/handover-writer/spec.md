# handover-writer Specification

## Purpose

TBD - created by archiving change handover-writer. Update Purpose after archive.

## Requirements

### Requirement: Saved to project memory
The Ledger SHALL save each handover in the handovers table with the file name as its pointer, and as a Markdown file in the session folder's Claude Code project memory folder, listing it in that folder's `MEMORY.md` without removing other lines or listing it twice. Every handover SHALL have its own file: a second handover of the same session SHALL get a numbered name and SHALL NOT overwrite the first. The handovers table SHALL also record how many messages the session had when the handover was written. When the memory folder cannot be written, the handover SHALL still be kept in the table with an empty pointer.

#### Scenario: Memory file
- **WHEN** a handover is written
- **THEN** a file with its text exists in the project's memory folder and `MEMORY.md` lists it once

#### Scenario: Second handover
- **WHEN** a session gets a second handover
- **THEN** the first file is unchanged, the second has a different name and `MEMORY.md` lists both

### Requirement: Failed handover and retry
A failed run SHALL be remembered with its reason and shown on the Timeline card, whatever the session's status, until a run succeeds. It SHALL NOT be retried on its own. Retry SHALL reopen the confirmation with a new estimate. `POST /api/sessions/{id}/handover/write` and its estimate route SHALL answer 409 with the reason when the session is not allowed, and SHALL be refused for a request that is not from this machine. A failure SHALL save no handover.

#### Scenario: Failure
- **WHEN** Claude cannot be reached
- **THEN** the card shows the failure and a Retry and nothing was saved

#### Scenario: Retry succeeds
- **WHEN** the user retries, confirms and Claude answers
- **THEN** the failure is cleared and the session is Handed over

#### Scenario: Extension point
- **WHEN** a handover is saved
- **THEN** the response carries `issue: null` and a single after-save hook runs, which a later change uses to create the resume issue with no Claude call

### Requirement: A handover offers a resume prompt
`GET /api/sessions/{id}/handover` and the Timeline card's handover SHALL carry the handover's resume prompt and its follow-up (number, title, status), or the reason the follow-up is missing, as defined by the handover-issue capability.

#### Scenario: Card payload
- **WHEN** a Timeline card of a handed-over session is read
- **THEN** its handover holds the resume prompt and the follow-up

### Requirement: Handover on request
When the user confirms Write handover for a session that is Your turn, Ended or Handed over, the Ledger SHALL ask Claude Sonnet through the user's Claude Code login, headless and excluded from Live and the Timeline, and save the answer as the session's handover. The handover SHALL cover the goal, what is done, open decisions, the next step and the files touched. The prompt SHALL carry at most 60,000 characters (about 15,000 tokens) and the saved handover at most 8,000 characters (about 2,000 tokens). The project folder SHALL come from the session's transcript, so an Ended session works. A session that is Working, Working in background or Needs you SHALL NOT be handed over. On a Handed over session the action SHALL read Write handover again and replace the latest handover.

#### Scenario: Ended session
- **WHEN** the user confirms Write handover on an Ended session
- **THEN** a handover is saved in the handovers table and the project's memory folder and the session is Handed over

#### Scenario: Busy session
- **WHEN** a session is Working or Needs you
- **THEN** no handover is written and the reason is shown
