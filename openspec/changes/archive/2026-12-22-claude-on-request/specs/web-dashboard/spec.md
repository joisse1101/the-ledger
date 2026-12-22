## REMOVED Requirements

### Requirement: Failed handover and Resume from handover on the Timeline
**Reason**: Handover and summary runs are now user-started actions with a confirmation; their failure and Retry are covered by the Timeline Claude actions requirement.
**Migration**: Use Write handover on the card; Retry reopens the confirmation.

## ADDED Requirements

### Requirement: Timeline cards offer Summarise and Write handover
Each Timeline card SHALL offer Summarise and Write handover as normal (not primary) buttons beside Copy resume command. Pressing one SHALL open the confirmation of `claude-on-request`, then show Running ("Writing the handover with Claude Sonnet. You can leave this page."), then Done ("Handover written." or "Summary added to the card: checkpoint HH:MM, written by Claude Haiku.") or Failed ("The handover could not be written: <reason> Nothing was saved.") with Retry. When a session has no new text, Summarise SHALL be off with "Nothing new since the last summary at HH:MM." On Working and Working in background the buttons SHALL be off with "A turn is running. Wait until it ends.", on Needs you with "Answer the question first.", and on another device with "Only on the PC the Ledger runs on." The reason SHALL be text next to the buttons, not only a tooltip. On a Handed over card Write handover SHALL read Write handover again.

#### Scenario: Confirm and run
- **WHEN** the user presses Write handover and confirms
- **THEN** the card shows Running, then Handed over with Read handover

#### Scenario: Cancel
- **WHEN** the user presses Cancel in the dialog
- **THEN** nothing runs and the card is unchanged

#### Scenario: Not offered
- **WHEN** the card is Working
- **THEN** both buttons are off and the turn-running reason is shown

#### Scenario: Remote device
- **WHEN** the page is open on another device
- **THEN** both buttons are off with the PC-only reason

### Requirement: The progress report can summarise missing notes
The progress report SHALL offer one button, Summarise missing notes, for the finished sessions (Ended or Handed over) in its range that have no summary. Pressing it SHALL show one combined estimate ("Summarise N sessions with Claude Haiku? Sends about X tokens in total and replies with up to about Y."), at most 10 sessions per press with the 10 newest chosen and the rest said to remain, then Running k of N, then Done. A failed session SHALL be named, the sessions that worked SHALL stay saved, and Retry failed ones SHALL show a new combined estimate for just those. When none is missing the button SHALL be off with "Every finished session already has a summary."; on another device with "Only on the PC the Ledger runs on." A finished session without a summary SHALL show "No summary yet", and sessions still running SHALL never be summarised here.

#### Scenario: Two missing
- **WHEN** two finished sessions have no summary and the user confirms
- **THEN** both are summarised and their rows show the new summaries

#### Scenario: One fails
- **WHEN** one of two runs fails
- **THEN** the page names it, keeps the other summary and offers Retry failed ones

#### Scenario: Nothing missing
- **WHEN** every finished session has a summary
- **THEN** the button is off with the stated reason
