## ADDED Requirements

### Requirement: No tool starts a Claude run
The server SHALL offer no tool that estimates or starts a Claude run (summary, handover or report summaries). `get_progress_report` SHALL stay read-only and SHALL NOT call Claude.

#### Scenario: Tool list
- **WHEN** a client lists the tools
- **THEN** none of them starts a Claude run
