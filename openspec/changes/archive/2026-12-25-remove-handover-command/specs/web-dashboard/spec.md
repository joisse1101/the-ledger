# Spec Delta

## MODIFIED Requirements

### Requirement: Hand over is on every session
Every session that is not Handed over SHALL offer `Hand over…`, which opens the flag dialog with Hand over chosen. When it cannot be used the button SHALL be off and its reason SHALL be shown as text.

#### Scenario: Session that needs an answer
- **WHEN** a session is Needs you
- **THEN** `Hand over…` is off with "Answer the question first."

#### Scenario: Working session
- **WHEN** a session is Working or Working in background
- **THEN** `Hand over…` is off with "A turn is running. Wait until it ends."

#### Scenario: Failed handover on a Working session
- **WHEN** a handover failed and its session is Working again
- **THEN** Try again is off until the turn ends

#### Scenario: Ended session
- **WHEN** the user presses `Hand over…` on an Ended session
- **THEN** the flag dialog opens for that session with Hand over chosen
