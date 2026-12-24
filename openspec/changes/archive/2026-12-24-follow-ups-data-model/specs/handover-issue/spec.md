# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: A handover creates a resume issue`
- TO: `### Requirement: A handover creates a follow-up`
- FROM: `### Requirement: The resume prompt points at the handover and the issue`
- TO: `### Requirement: The resume prompt points at the handover and the follow-up`

## MODIFIED Requirements

### Requirement: A handover creates a follow-up
When a handover is saved, the Ledger SHALL make or update its Handover follow-up, titled with the session's title and in the session's project, in the same request and with no call to Claude. The handover's response SHALL carry the follow-up. When it cannot be made the handover SHALL still be saved, the response SHALL carry the reason, and the card SHALL offer a retry that makes only the follow-up, calls no Claude, and returns the existing follow-up when there is one.

#### Scenario: Handover with issue
- **WHEN** a handover is written for the session "Flaky widget startup test"
- **THEN** a Waiting Handover follow-up "Flaky widget startup test" exists and no extra Claude call was made

#### Scenario: Issue fails
- **WHEN** the handover is saved but its follow-up cannot be made
- **THEN** the handover is kept, the response names the reason and the card offers a retry

#### Scenario: Retry twice
- **WHEN** the retry is called after the follow-up exists
- **THEN** the existing follow-up is returned and no second one is made

### Requirement: The resume prompt points at the handover and the follow-up
A handover's resume prompt SHALL tell a new session to read the handover file first, name that file, and name the follow-up as "(Ledger follow-up FU-<n>)". It SHALL NOT contain the handover text or a user name. It SHALL be offered only where a handover exists and its follow-up is not Done, disabled with a reason when the handover has no saved file.

#### Scenario: Prompt text
- **WHEN** a session with a Waiting handover FU-153 asks for its resume prompt
- **THEN** the text names the handover file and "Ledger follow-up FU-153"

#### Scenario: No file saved
- **WHEN** the handover has an empty file pointer
- **THEN** the prompt is not offered, with "No handover file was saved"

## REMOVED Requirements

### Requirement: One issue follows the work across handovers
**Reason**: Each handover is its own follow-up, so finished handovers do not stay open.
**Migration**: See "Handing over again updates or starts a follow-up" in follow-ups.

### Requirement: The issue keeps its own trace
**Reason**: Every follow-up now keeps a history.
**Migration**: See "A follow-up keeps its history" in follow-ups.

### Requirement: A resume is found by the Ledger
**Reason**: The rule moved, and a pickup now closes the handover.
**Migration**: See "The Ledger finds a handover's pickup" in follow-ups.

### Requirement: Only the user resolves a handover issue
**Reason**: Waiting for the user to resolve each handover caused the pile-up.
**Migration**: A handover is Done when a session continues it. The user can undo or reopen it.

### Requirement: A live session can be linked by hand
**Reason**: Any known session can be linked, not only a live one, and to any follow-up.
**Migration**: See "The user can link a session by hand" and "Undo restores what was there before" in follow-ups.
