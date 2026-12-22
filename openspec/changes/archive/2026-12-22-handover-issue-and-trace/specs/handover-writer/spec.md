## MODIFIED Requirements

### Requirement: Saved to project memory
The Ledger SHALL save each handover in the handovers table with the file name as its pointer, and as a Markdown file in the session folder's Claude Code project memory folder, listing it in that folder's `MEMORY.md` without removing other lines or listing it twice. Every handover SHALL have its own file: a second handover of the same session SHALL get a numbered name and SHALL NOT overwrite the first. The handovers table SHALL also record how many messages the session had when the handover was written. When the memory folder cannot be written, the handover SHALL still be kept in the table with an empty pointer.

#### Scenario: Memory file
- **WHEN** a handover is written
- **THEN** a file with its text exists in the project's memory folder and `MEMORY.md` lists it once

#### Scenario: Second handover
- **WHEN** a session gets a second handover
- **THEN** the first file is unchanged, the second has a different name and `MEMORY.md` lists both

## ADDED Requirements

### Requirement: A handover offers a resume prompt
`GET /api/sessions/{id}/handover` and the Timeline card's handover SHALL carry the handover's resume prompt, its issue (id, title, status) or the reason the issue is missing, as defined by the handover-issue capability.

#### Scenario: Card payload
- **WHEN** a Timeline card of a handed-over session is read
- **THEN** its handover holds the resume prompt and the issue
