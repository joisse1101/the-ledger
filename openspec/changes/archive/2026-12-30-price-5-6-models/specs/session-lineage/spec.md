# Spec Delta

## ADDED Requirements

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
