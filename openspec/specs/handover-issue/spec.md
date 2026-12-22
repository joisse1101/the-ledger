# handover-issue Specification

## Purpose

The issue a handover creates: it tracks the paused work from the handover to the session that resumed it, until the user resolves it, so that the user and tools can see where the work went.

## Requirements

### Requirement: A handover creates a resume issue
When a handover is saved, the Ledger SHALL create one issue titled "Resume: " plus the session's title, in the session's project repo, with status Handed over, in the same request and with no call to Claude. The handover's response SHALL carry the issue. When the issue cannot be created the handover SHALL still be saved, the response SHALL carry the reason, and the card SHALL offer Retry creating the issue. That retry SHALL create only the issue, SHALL NOT call Claude or ask for a confirmation, SHALL be refused for a request that is not from this machine, and SHALL return the existing issue when the handover already has one.

#### Scenario: Handover with issue
- **WHEN** a handover is written for the session "Flaky widget startup test"
- **THEN** an issue "Resume: Flaky widget startup test" exists with status Handed over and one Handover evidence item, and no extra Claude call was made

#### Scenario: Issue fails
- **WHEN** the handover is saved but the issue cannot be created
- **THEN** the handover is kept, the response names the reason and the card offers Retry creating the issue

#### Scenario: Retry twice
- **WHEN** Retry creating the issue is called after the issue already exists
- **THEN** the existing issue is returned and no second issue is made

### Requirement: One issue follows the work across handovers
A handover for a session that belongs to an unresolved handover issue, as the session that wrote its handover or as the session that carries it, SHALL be added to that issue as another Handover evidence item and a "Handed over again" trace line, and the issue SHALL return to Handed over. A handover for a session that belongs to no unresolved handover issue SHALL create a new issue.

#### Scenario: Second handover on the carrier
- **WHEN** the session that resumed an issue writes its own handover
- **THEN** the same issue lists two Handover items, shows "Handed over again" and has status Handed over

#### Scenario: Earlier issue resolved
- **WHEN** a handover is written for a session whose earlier handover issue was resolved
- **THEN** a new "Resume: <title>" issue is created

### Requirement: The issue keeps its own trace
The Ledger SHALL record, per handover issue, an event for each handover written, each resume, each manual link, each Mark resolved and each Reopen, with its time, how it was found (by the Ledger, by session id, by prompt, by hand or by the user) and, for a session, the session id, its title at that time and the handover file name. Events SHALL stay when their session is deleted, and an event of a deleted session SHALL read "session deleted" with its text. The trace SHALL show the events oldest first, name the session that carries the issue now while it is Resumed, and name the last carrier while it is Handed over again or Resolved.

#### Scenario: Deleted session
- **WHEN** the session that wrote a handover is deleted
- **THEN** its "Handover written" event and its Handover item remain, marked session deleted

#### Scenario: Last carrier
- **WHEN** an issue was resumed in "day two" and handed over again
- **THEN** the trace shows Handed over again and "Last carrier: day two"

### Requirement: A resume is found by the Ledger
The Ledger SHALL move a Handed over issue to Resumed by itself when either the session that wrote its latest handover gets new messages after the handover (or runs a turn now), or another session starts whose first prompt holds the handover file name or "Ledger issue #" and the issue number. A session found from its prompt SHALL carry the issue, the event time SHALL be that session's start, and the original session SHALL stay Handed over. A session resumed by its own id SHALL show Working while its turn runs and Handed over when it ends, and the issue SHALL show Resumed meanwhile. The Ledger's own headless runs SHALL never count as a resume. Reading issues, reading a trace and any caller on another device SHALL NOT record or change anything; only the refresh of the session snapshot records a resume. Metadata a session appends without a new message SHALL NOT count.

#### Scenario: Same session id
- **WHEN** a handed-over session gets a new prompt
- **THEN** it is Working while the turn runs, the issue is Resumed with that session as carrier, and the trace says it was found from the session id

#### Scenario: New session from the prompt
- **WHEN** a new session starts with the copied resume prompt as its first message
- **THEN** the issue is Resumed with the new session as carrier, the original session stays Handed over, and the new session's card shows "Resumes: <issue title>"

#### Scenario: Headless run quoting the prompt
- **WHEN** a headless Ledger run's transcript contains the file name or the issue number
- **THEN** nothing is recorded

#### Scenario: Metadata only
- **WHEN** a transcript changes without a new message
- **THEN** the issue stays Handed over

#### Scenario: A read does not write
- **WHEN** the Issues list or the trace is read before the snapshot refreshed
- **THEN** no event is recorded by that read

### Requirement: Only the user resolves a handover issue
A handover issue SHALL close only when the user presses Mark resolved. A carrier that ended without a new handover SHALL only produce a hint ("Resolve it if the work is finished"). Resolving SHALL record an event, SHALL stop the issue's handovers from holding sessions in Handed over, and SHALL leave Copy resume prompt and Link a live session out of the issue. Reopen SHALL put the issue back to the status it had before it was resolved. Evidence SHALL still be addable to a resolved issue.

#### Scenario: Carrier ended
- **WHEN** the carrier session ends with a result and the issue is Resumed
- **THEN** the issue stays Resumed and shows the hint

#### Scenario: Resolve and reopen
- **WHEN** a Handed over issue is resolved and then reopened
- **THEN** it is Handed over again and the trace shows both events

### Requirement: A live session can be linked by hand
The user SHALL be able to link a session to a handover issue by hand and to remove that link. A link SHALL be recorded as an event, SHALL make the issue Resumed with that session as carrier and SHALL be refused as not found when no such session exists. Removing a link SHALL remove its event from the trace and SHALL put the issue back to the status the remaining events give. Only links made by hand SHALL be removable. Linking the session that is already the carrier SHALL be refused. Both actions SHALL be refused for a request that is not from this machine.

#### Scenario: Link
- **WHEN** a live session is linked to a Handed over issue
- **THEN** the issue is Resumed, the trace shows "Linked by hand" and the session is the carrier

#### Scenario: Session gone
- **WHEN** the chosen session no longer exists
- **THEN** the request is refused as not found with "Session not found" and nothing is recorded

#### Scenario: Remove link
- **WHEN** a hand link is removed
- **THEN** its event is gone and the issue returns to its earlier status

### Requirement: The resume prompt points at the handover and the issue
A handover's resume prompt SHALL be three lines: that the work resumes from the handover in the user's project memory, the handover file path with the home folder written as `~`, and "Issue: Resume: <title> (Ledger issue #<n>). Read the handover, then continue where it stops." It SHALL NOT contain the handover text or a user name. It SHALL be offered only where a handover exists and the issue is not resolved, disabled with a reason when the handover has no saved file or the session was deleted.

#### Scenario: Prompt text
- **WHEN** a session with a handover and issue 153 asks for its resume prompt
- **THEN** the text names the handover file under `~/.claude/projects/` and "Ledger issue #153"

#### Scenario: No file saved
- **WHEN** the handover has an empty file pointer
- **THEN** Copy resume prompt is disabled with "No handover file was saved"
