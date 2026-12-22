## REMOVED Requirements

### Requirement: Hourly checkpoint summaries
**Reason**: Claude runs only on request; the timer and its interval setting are deleted.
**Migration**: Use Summarise on a Timeline card or Summarise missing notes in the progress report.

## ADDED Requirements

### Requirement: Summaries on request
When the user confirms Summarise for a session, the Ledger SHALL summarise the session's new user and assistant text since its last good checkpoint, together with the previous summary, on Haiku, and save the result as a checkpoint with source `ledger` and state `ok`. The prompt SHALL carry at most 30,000 characters (about 7,500 tokens) and the saved summary at most 1,200 characters (about 300 tokens). A session with no new text SHALL be offered no run.

#### Scenario: New lines are summarised
- **WHEN** a session has new text and the user confirms
- **THEN** a checkpoint with the summary is saved and records the line it covers

#### Scenario: Nothing new
- **WHEN** a session has no new text since its last good checkpoint
- **THEN** the estimate says so, no Claude call is made and the card says "Nothing new was said since the last summary at HH:MM, so there is nothing to summarise."

## MODIFIED Requirements

### Requirement: Failed summaries and Retry
A failed run (Claude missing, signed out, a non-zero exit, a timeout, empty output) SHALL save a checkpoint in state `failed` with a short reason, and SHALL NOT advance the session's summarised position. A repeat failure with the same reason SHALL NOT add another failed row. Retry SHALL reopen the confirmation with a new estimate. `POST /api/sessions/{id}/checkpoints/summarise` and its estimate route SHALL accept local requests only.

#### Scenario: Failure is stored
- **WHEN** the subprocess exits non-zero
- **THEN** a failed checkpoint with the reason is stored and the next run covers the same lines

#### Scenario: Retry succeeds
- **WHEN** the user presses Retry, confirms, and the run succeeds
- **THEN** an ok checkpoint becomes the latest one and the failed notice goes away

#### Scenario: Retry from a remote device
- **WHEN** a non-local request asks for an estimate or a run
- **THEN** it is refused

### Requirement: Plan-usage cost is stated
The confirmation for every summary and the Settings "Claude calls" card SHALL say that a run sends transcript text to Claude through the user's login and counts against their plan usage, and the wiki SHALL say the same.

#### Scenario: Confirmation
- **WHEN** the user presses Summarise
- **THEN** the dialog states the plan-usage cost before anything runs

#### Scenario: Settings card
- **WHEN** the user opens Settings
- **THEN** the Claude calls card states the plan-usage cost
