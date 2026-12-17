# checkpoint-summariser Specification

## Purpose

TBD - created by archiving change checkpoint-summariser. Update Purpose after archive.

## Requirements

### Requirement: Hourly checkpoint summaries
Every interval (1 h or 2 h, set in Settings, 1 h by default) the Ledger SHALL summarise, for each session whose transcript changed in the last 24 hours and holds new user or assistant text since its last good checkpoint, those new lines plus the previous summary, and save the result as a checkpoint with source `ledger` and state `ok`. A session with no new text SHALL get no checkpoint. One run SHALL summarise at most 10 sessions, newest first.

#### Scenario: New lines are summarised
- **WHEN** a session has new text since its last checkpoint and the job runs
- **THEN** a checkpoint with the model's summary is saved and records the transcript line it covers

#### Scenario: Nothing new
- **WHEN** a session has no new text since its last good checkpoint
- **THEN** the job makes no model call for it

### Requirement: The model call
The Ledger SHALL write each summary by running `claude -p --model haiku` as a subprocess with no console window, with `--disable-slash-commands`, `--strict-mcp-config` and no allowed tools, and never `--bare`. The prompt SHALL go in on standard input.

#### Scenario: Command line
- **WHEN** the summariser runs
- **THEN** the command carries those flags and no `--bare`

### Requirement: Failed summaries and Retry
A failed run (Claude missing, signed out, a non-zero exit, a timeout, empty output) SHALL save a checkpoint in state `failed` with a short reason, and SHALL NOT advance the session's summarised position. A repeat failure with the same reason SHALL NOT add another failed row. `POST /api/sessions/{id}/checkpoints/retry`, local requests only, SHALL run the summary for that session at once and answer with the new checkpoint.

#### Scenario: Failure is stored
- **WHEN** the subprocess exits non-zero
- **THEN** a failed checkpoint with the reason is stored and the next run covers the same lines

#### Scenario: Retry succeeds
- **WHEN** Retry is requested for a session with a failed latest checkpoint and the run succeeds
- **THEN** an ok checkpoint becomes the latest one and the failed notice goes away

#### Scenario: Retry from a remote device
- **WHEN** a non-local request asks for Retry
- **THEN** it is refused

### Requirement: Headless runs stay out
Runs the summariser starts SHALL use a dedicated folder under the data folder as their working directory and the environment variable `LEDGER_HEADLESS=1`. Sessions started there SHALL NOT appear in Live, the Timeline, the session lists or checkpointing, and the Claude Code hooks SHALL do nothing when `LEDGER_HEADLESS` is set.

#### Scenario: Scanner skips the folder
- **WHEN** a transcript or registry entry has its working directory inside that folder
- **THEN** it is not listed

#### Scenario: Hook skips the marker
- **WHEN** a hook runs with `LEDGER_HEADLESS` set
- **THEN** it exits without recording or relaying anything

### Requirement: Plan-usage cost is stated
The Settings card for the interval and the wiki SHALL say that each checkpoint sends the new transcript lines to Claude through the user's login and counts against their plan usage.

#### Scenario: Settings card
- **WHEN** the user opens Settings
- **THEN** the checkpoint card states the plan-usage cost
