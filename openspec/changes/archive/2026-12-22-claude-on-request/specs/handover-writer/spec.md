## REMOVED Requirements

### Requirement: Handover after a quiet spell
**Reason**: Claude runs only on request; the quiet-spell timer and the `handover.after_minutes` setting are deleted.
**Migration**: Use Write handover on a Timeline card.

## ADDED Requirements

### Requirement: Handover on request
When the user confirms Write handover for a session that is Your turn, Ended or Handed over, the Ledger SHALL ask Claude Sonnet through the user's Claude Code login, headless and excluded from Live and the Timeline, and save the answer as the session's handover. The handover SHALL cover the goal, what is done, open decisions, the next step and the files touched. The prompt SHALL carry at most 60,000 characters (about 15,000 tokens) and the saved handover at most 8,000 characters (about 2,000 tokens). The project folder SHALL come from the session's transcript, so an Ended session works. A session that is Working, Working in background or Needs you SHALL NOT be handed over. On a Handed over session the action SHALL read Write handover again and replace the latest handover.

#### Scenario: Ended session
- **WHEN** the user confirms Write handover on an Ended session
- **THEN** a handover is saved in the handovers table and the project's memory folder and the session is Handed over

#### Scenario: Busy session
- **WHEN** a session is Working or Needs you
- **THEN** no handover is written and the reason is shown

## MODIFIED Requirements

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
