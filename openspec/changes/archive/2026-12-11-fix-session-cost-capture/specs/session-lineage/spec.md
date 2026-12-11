# Spec Delta

## ADDED Requirements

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
