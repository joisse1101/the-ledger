# Spec Delta

## MODIFIED Requirements

### Requirement: Durable retention of transcript summaries
The system SHALL retain a summary row for every session transcript it has ever scanned, in a store
that is never deleted by the app's own startup, shutdown, or refresh cycle, keyed by session ID. Each row SHALL also keep the session's parent session id and a summary of each of its subagents.

#### Scenario: Session pruned from disk
- **WHEN** a session's transcript file is removed from disk (by Claude Code's own cleanup) and a
  subsequent scan runs
- **THEN** the session's previously recorded summary row SHALL remain present in the durable store

#### Scenario: Pruned session keeps its helpers
- **WHEN** a session that started subagents is pruned from disk and a later scan runs
- **THEN** its preserved row still has its parent session id and its subagent summaries

### Requirement: Deletion purges the durable store too
Deleting a session's transcript, or a project's transcripts, through the app's existing delete
flows SHALL also remove the matching row(s), and their subagent summaries, from the durable store. A project's transcripts include
those of sessions that ran in its Claude Code worktrees.

#### Scenario: Session deleted by the user
- **WHEN** a user deletes a session transcript through the existing delete flow
- **THEN** its row SHALL be removed from both the live snapshot and the durable store, and it SHALL
  NOT reappear on a later read

#### Scenario: Project deleted by the user
- **WHEN** a user deletes a project
- **THEN** every transcript row belonging to that project, including rows for sessions that ran in
  its worktrees, SHALL be removed from the durable store as well as the live snapshot
