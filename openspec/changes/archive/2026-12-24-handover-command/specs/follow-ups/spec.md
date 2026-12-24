# Spec Delta

## ADDED Requirements

### Requirement: A handover saved during a turn does not close itself
When a session saves its own handover while its turn runs, the rest of that turn SHALL NOT count as continuing the work. The session SHALL read Handed over once the turn ends. Only a message after that SHALL count as a pickup by the same session.

#### Scenario: The turn ends
- **WHEN** a session saves its handover and its turn then ends
- **THEN** the follow-up is Waiting and the session reads Handed over

#### Scenario: Later message
- **WHEN** the user sends that session a message afterwards
- **THEN** the handover is Done and names the same session

#### Scenario: The session closes at once
- **WHEN** the session's process exits right after the turn
- **THEN** the follow-up stays Waiting and the session reads Handed over
