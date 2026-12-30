# session-lineage Specification

## Purpose

Finds the helpers each Claude Code session started, the Agent-tool subagents and the `claude -p` child sessions, links each one to the session that started it, and estimates what each one cost. This lets the dashboard show sessions as a tree.

## Requirements

### Requirement: Subagents are read from their transcripts
The system SHALL find every subagent transcript Claude Code saved for a session and record it as a subagent of that session. For each one it SHALL record the agent type, description, model, start and end times, and message count. The parent session is the one whose folder the subagent's transcript sits in.

#### Scenario: Session with two subagents
- **GIVEN** a session `mock-session-a` whose folder holds two subagent transcripts
- **WHEN** the ledger scans transcripts
- **THEN** `mock-session-a` has two subagents, each with its type, description, model and times

#### Scenario: Subagent with no side file
- **GIVEN** a subagent transcript with no metadata file beside it
- **WHEN** the ledger scans transcripts
- **THEN** the subagent is still recorded, with its model taken from its own turns and its type shown as unknown

#### Scenario: Unreadable subagent transcript
- **GIVEN** a subagent transcript that cannot be read or parsed
- **WHEN** the ledger scans transcripts
- **THEN** that subagent is skipped and the parent session and its other subagents are recorded as usual

### Requirement: Nested subagents keep their own parent
When a subagent was started by another subagent, the system SHALL record which subagent started it. A subagent started from the session's main thread SHALL have no parent subagent.

#### Scenario: Subagent started by a subagent
- **GIVEN** subagent `mock-agent-b` was started by an Agent tool call inside subagent `mock-agent-a`
- **WHEN** the ledger scans transcripts
- **THEN** `mock-agent-b` is recorded with `mock-agent-a` as its parent subagent

#### Scenario: Starting call not found
- **GIVEN** a subagent whose starting tool call appears in no transcript of its session
- **WHEN** the ledger scans transcripts
- **THEN** it is recorded directly under the session

### Requirement: Each subagent has an estimated cost
The system SHALL estimate each subagent's cost from its own recorded usage and this app's pricing table, counting each response once. A subagent cost SHALL always be marked as an estimate. A subagent with a model the pricing table does not recognize SHALL name that model as unpriced.

#### Scenario: Priced subagent
- **GIVEN** a subagent whose turns all use a model in the pricing table
- **WHEN** the ledger scans transcripts
- **THEN** the subagent has an estimated cost equal to the sum of its priced responses

#### Scenario: Unpriced model
- **GIVEN** a subagent with turns on a model the pricing table does not recognize
- **WHEN** the ledger scans transcripts
- **THEN** its estimate covers only the priced turns and names the unrecognized model

### Requirement: Cost estimates use each model's own prices
The system SHALL price each response in a cost estimate with the input, output and cache-read prices of the model that wrote it. The cache-read price SHALL be set per model and SHALL NOT be derived from one rate shared by all models. This SHALL hold for a session's main thread and for its subagents.

#### Scenario: Claude Opus 5.6 is priced
- **GIVEN** a session with no exact cost and one Claude Opus 5.6 response of 1,000,000 input and 1,000,000 output tokens
- **WHEN** the ledger scans transcripts
- **THEN** its estimated cost is $24.00 and no model is named as unpriced

#### Scenario: Claude Sonnet 5.6 is priced
- **GIVEN** a session with no exact cost and one Claude Sonnet 5.6 response of 1,000,000 input and 1,000,000 output tokens
- **WHEN** the ledger scans transcripts
- **THEN** its estimated cost is $12.00 and no model is named as unpriced

#### Scenario: Cache reads differ between models
- **GIVEN** responses that each read 1,000,000 tokens from the cache and use no other tokens
- **WHEN** their costs are estimated
- **THEN** the cost is $0.20 on Claude Opus 5.6, $0.10 on Claude Sonnet 5.6, $0.20 on Claude Fable 5.2, $0.25 on Claude Fable 5.1 and $0.50 on Claude Opus 5

#### Scenario: Subagent on a new model
- **GIVEN** a subagent with one Claude Sonnet 5.6 response that reads 1,000,000 tokens from the cache and uses no other tokens
- **WHEN** the ledger scans transcripts
- **THEN** the subagent's estimated cost is $0.10 and it names no unpriced model

### Requirement: A session's cost counts subagent spend once
An exact session cost, reported by Claude Code itself, already includes its subagents. The system SHALL leave it unchanged and SHALL NOT add subagent estimates to it. An estimated session cost SHALL be the main thread's estimate plus the estimates of all its subagents.

#### Scenario: Exact cost is not inflated
- **GIVEN** a session with an exact cost of $2.00 and subagents estimated at $0.50 in total
- **WHEN** the session's cost is shown
- **THEN** it is $2.00

#### Scenario: Estimate includes subagents
- **GIVEN** a session with no exact cost, a main-thread estimate of $1.20 and subagents estimated at $0.30
- **WHEN** the session's cost is shown
- **THEN** it is $1.50, marked as an estimate

### Requirement: Sessions hand their id to the commands they run
With the lineage hook installed, every Claude Code session SHALL make its own session id available to the shell commands it runs, through both its Bash tool and its PowerShell tool. A `claude` process started from one of those commands then inherits it. The hook SHALL never block or fail a session start: on any error it SHALL exit quietly and print nothing.

#### Scenario: Id reaches a shell command
- **GIVEN** the lineage hook is installed and session `mock-session-a` starts
- **WHEN** the session runs a Bash or PowerShell command
- **THEN** that command's environment carries `mock-session-a` as the parent id

#### Scenario: Hook error
- **GIVEN** the lineage hook cannot write its environment entry
- **WHEN** a session starts
- **THEN** the session starts normally and the hook prints nothing

### Requirement: Child sessions are linked to their parent
When a session starts and an inherited parent id names a different session, the lineage hook SHALL record a link from that parent to the new session in a file the ledger owns. The record SHALL NOT depend on the ledger running. The system SHALL show such a session as a child of its parent, at any depth.

#### Scenario: Headless child
- **GIVEN** the lineage hook is installed and session `mock-session-a` runs `claude -p`, which starts session `mock-session-b`
- **WHEN** the ledger next scans
- **THEN** `mock-session-b` is shown as a child of `mock-session-a`

#### Scenario: Grandchild
- **GIVEN** child session `mock-session-b` runs `claude -p`, which starts `mock-session-c`
- **WHEN** the ledger next scans
- **THEN** `mock-session-c` is a child of `mock-session-b`, which is a child of `mock-session-a`

#### Scenario: Ledger not running
- **GIVEN** the ledger is stopped when a child session starts
- **WHEN** the ledger starts later
- **THEN** the link is shown

#### Scenario: Top-level session
- **WHEN** a session starts with no inherited parent id
- **THEN** no link is recorded and it is shown as a top-level session

### Requirement: Links are never invented
The system SHALL show a session as a child only when the lineage hook recorded a link for it. Repeated records of the same link SHALL count once. A link from a session to itself, or one that would make a session its own ancestor, SHALL be ignored. Sessions that started before the hook was installed SHALL stay top-level.

#### Scenario: Resumed child
- **GIVEN** a child session is resumed from the same parent and the hook records its link again
- **WHEN** the ledger scans
- **THEN** the child has one parent and appears once under it

#### Scenario: Cycle
- **GIVEN** recorded links that would make `mock-session-a` an ancestor of itself
- **WHEN** the ledger scans
- **THEN** the link that closes the cycle is ignored and both sessions are still listed

### Requirement: Lineage survives transcript pruning
The system SHALL keep each session's parent link and its subagent summaries in the durable history store. A session pruned from disk still shows its place in the tree and its subagents.

#### Scenario: Parent transcript pruned
- **GIVEN** a child session whose parent's transcript was pruned from disk but is preserved in the history store
- **WHEN** the ledger lists sessions
- **THEN** the child is still shown under its parent

### Requirement: A placeholder cost total is not an exact cost
The system SHALL accept the last cost total recorded by Claude Code as an exact session cost only when it is a running total: it is above zero, or it records usage for at least one model. A total of zero with no per-model usage SHALL be treated as no reported cost, and the session's cost SHALL be an estimate that includes its subagents.

#### Scenario: Placeholder total with real activity
- **GIVEN** a session whose only recorded cost total is $0 with no per-model usage, whose main thread has priced responses costing $2.00, and whose subagents are estimated at $0.50 in total
- **WHEN** the ledger scans transcripts
- **THEN** the session's cost is $2.50, marked as an estimate

#### Scenario: Real running total is kept
- **GIVEN** a session whose last recorded cost total is $2.00 with per-model usage, and subagents estimated at $0.50 in total
- **WHEN** the ledger scans transcripts
- **THEN** the session's cost is $2.00, marked exact

#### Scenario: Placeholder total after a real one
- **GIVEN** a session whose last recorded cost total is $0 with no per-model usage, written after an earlier real total, and whose main thread has priced responses costing $2.00
- **WHEN** the ledger scans transcripts
- **THEN** the session's cost is $2.00, marked as an estimate

#### Scenario: Placeholder total with no activity
- **GIVEN** a session whose only recorded cost total is $0 with no per-model usage and which has no priced responses
- **WHEN** the ledger scans transcripts
- **THEN** the session's cost is $0.00, marked as an estimate

### Requirement: A placeholder response is not an unpriced model
The system SHALL NOT price, and SHALL NOT name as an unpriced model, a response that Claude Code wrote locally with no model call behind it (recorded with the model name `<synthetic>`). This SHALL hold for a session's main thread and for its subagents.

#### Scenario: Session with a placeholder response
- **GIVEN** a session whose turns use only priced models, plus one `<synthetic>` response with zero usage
- **WHEN** the ledger scans transcripts
- **THEN** the session names no unpriced model and its cost is unchanged by the placeholder

#### Scenario: Subagent with a placeholder response
- **GIVEN** a subagent whose turns use a priced model, plus one `<synthetic>` response
- **WHEN** the ledger scans transcripts
- **THEN** the subagent names no unpriced model, and neither does the session it belongs to

#### Scenario: A real unpriced model is still named
- **GIVEN** a session with a turn on a model the pricing table does not recognize, and a `<synthetic>` response
- **WHEN** the ledger scans transcripts
- **THEN** only the unrecognized model is named as unpriced
