# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Handed over holds until the handover is replaced or resolved`
- TO: `### Requirement: Handed over shows only while the follow-up is Waiting`

## MODIFIED Requirements

### Requirement: Handed over in the live list
`/api/live` SHALL list running processes only. A running session SHALL be `handed-over` when it is Your turn and its handover follow-up is Waiting, and SHALL have its running status otherwise. A session that is no longer running appears in the Timeline and the transcripts list, which SHALL use the same rule, and not in `/api/live`.

#### Scenario: Handed over, then used again
- **WHEN** a handed-over session gets a new prompt
- **THEN** it is Working, and Your turn when the turn ends

#### Scenario: Process gone
- **WHEN** a handed-over session's process exits
- **THEN** it leaves the Live list, is Handed over in the Timeline and Sessions list, and its handover stays readable

### Requirement: Handed over shows only while the follow-up is Waiting
A session SHALL be Handed over when its handover follow-up is Waiting and it is not Working, Working in background or Needs you. When the follow-up becomes Done the session SHALL show Your turn or Ended, and when it returns to Waiting the session SHALL be Handed over again. A handover whose follow-up could not be made SHALL count as Waiting. One rule SHALL decide this for every surface.

#### Scenario: Process gone
- **WHEN** a session with a Waiting handover has no running process
- **THEN** its status is Handed over

#### Scenario: Resumed in the same session
- **WHEN** a handed-over session gets a new prompt
- **THEN** it is Working while the turn runs, and Your turn when the turn ends

#### Scenario: Handover replaced or resolved
- **WHEN** another session picks up the handover, or the user marks it done
- **THEN** the first session shows Your turn or Ended on every surface

#### Scenario: Undone
- **WHEN** that pickup is undone
- **THEN** the first session is Handed over again
