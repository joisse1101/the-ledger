# claude-on-request Specification

## Purpose

TBD - created by archiving change claude-on-request. Update Purpose after archive.

## Requirements

### Requirement: Claude runs only when the user asks
The Ledger SHALL start a Claude run only from a user-started action behind a confirmation. No timer, startup task, setting, MCP tool or request without a confirmation SHALL start one.

#### Scenario: App running, nobody asks
- **WHEN** the app runs for any length of time and the user presses nothing
- **THEN** no Claude process is started

#### Scenario: Run without confirmation
- **WHEN** a request to run an action carries no `confirmed: true`
- **THEN** it is refused as invalid and nothing runs

### Requirement: Every run is estimated and confirmed first
Before a run, the dialog SHALL show a plan-usage warning, the model, about how many tokens it sends and the reply cap in tokens, never dollars. The estimate SHALL be the length of the exact prompt the run would send, divided by 4, worked out without calling Claude. The run SHALL start only after the user confirms, and Cancel SHALL run nothing. Retry after a failure SHALL go through the confirmation again.

#### Scenario: Estimate shown
- **WHEN** the user presses Write handover
- **THEN** the dialog names Claude Sonnet, shows about N tokens in and up to about M back, and says the run counts against the Claude plan

#### Scenario: Estimate loading
- **WHEN** the estimate is being worked out
- **THEN** the dialog says so and its confirm button is off

#### Scenario: Estimate failed
- **WHEN** the estimate cannot be worked out
- **THEN** the dialog says nothing was sent to Claude and offers Retry, which asks for the estimate again

### Requirement: Runs are for the PC only
The estimate and run routes SHALL answer 403 "Only on the PC the Ledger runs on." for a request that is not from this machine, and a page on another device SHALL show the same text beside each action, which stays visible but off.

#### Scenario: Another device
- **WHEN** a phone asks for an estimate
- **THEN** it is refused with 403 and the page shows the text next to the disabled button

### Requirement: Availability follows the session status
The actions on a session SHALL be on for Your turn, Ended and Handed over, and off with a stated reason for Working and Working in background ("A turn is running. Wait until it ends.") and for Needs you ("Answer the question first."). The server SHALL refuse a run for an off status with 409 and the same reason.

#### Scenario: Turn running
- **WHEN** a session is Working
- **THEN** both buttons show the turn-running reason in text and nothing runs when a request is sent

#### Scenario: Handed over
- **WHEN** a session is Handed over
- **THEN** Summarise and Write handover again are on

### Requirement: A run is tracked while it works
A run SHALL start with an answer of 202 and continue on the server. The card SHALL show Running, with the model, while it works, including after a page reload, and then Done or Failed with the reason. A second run for the same session SHALL be refused with 409 "Already running."

#### Scenario: Leave the page
- **WHEN** the user starts a run and closes the page
- **THEN** the run completes and the card shows its result when reopened

#### Scenario: Failed run
- **WHEN** Claude does not answer
- **THEN** the card shows the reason, nothing is saved and Retry reopens the confirmation
