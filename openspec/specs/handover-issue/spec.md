# handover-issue Specification

## Purpose

The issue a handover creates: it tracks the paused work from the handover to the session that resumed it, until the user resolves it, so that the user and tools can see where the work went.

## Requirements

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
