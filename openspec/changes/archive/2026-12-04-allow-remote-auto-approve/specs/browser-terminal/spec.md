# Spec Delta

## ADDED Requirements

### Requirement: The terminal view offers auto-approve for its session
The terminal view SHALL offer the auto-approve switch for the Claude session it shows, on the machine running the app and on a paired device allowed to use terminals. The switch SHALL appear only while that session is live, its session id is known, and the app has seen a relayed prompt. It SHALL show the current state, including the device that switched it on, and SHALL show the server's message when a switch is refused.

#### Scenario: Paired phone switches auto-approve on
- **WHEN** a paired phone has a live session's terminal open while Remote mode is ready and the user turns the switch on
- **THEN** auto-approve is on for that session, and the Sessions page on the PC shows it as on, switched on by that phone

#### Scenario: PC uses the switch in the terminal view
- **WHEN** the PC's own browser has a live session's terminal open
- **THEN** the terminal view shows the same auto-approve switch, with the same state as the Sessions page

#### Scenario: Session id not known yet
- **WHEN** a portal session has just started and its Claude session id is not known yet
- **THEN** the terminal view shows no auto-approve switch until it is known

#### Scenario: Session no longer live
- **WHEN** the session shown in the terminal view has exited
- **THEN** no auto-approve switch is shown

#### Scenario: No prompt relayed yet
- **WHEN** no prompt has been relayed since the backend started
- **THEN** the terminal view shows no auto-approve switch

#### Scenario: Switch refused
- **WHEN** the server refuses a switch, for example because Remote mode turned off a moment earlier
- **THEN** the switch keeps its previous state and the terminal view shows the refusal message
