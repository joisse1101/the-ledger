# Spec Delta

## ADDED Requirements

### Requirement: A portal session's prompts reach the app without the relay hook
Every permission request and multiple-choice question of a portal session SHALL become a pending prompt of its live session, whether or not the relay hook is installed, and SHALL be shown in the Live list and in the conversation view. Whichever surface answers first SHALL win, auto-approve SHALL apply as for relayed prompts, and the Remote mode gate SHALL apply to other devices. Each request SHALL become one pending prompt, never two.

#### Scenario: Answered from the Live list
- **WHEN** a portal session asks to run a command and the user approves it from the Live list
- **THEN** the command runs, and the conversation view shows the prompt as allowed

#### Scenario: Relay hook installed too
- **WHEN** the relay hook is installed and a portal session asks to run a command
- **THEN** the Live list shows exactly one pending prompt for it

#### Scenario: Auto-approve applies
- **WHEN** auto-approve is on for a portal session and it asks for a prompt the auto-approve rules allow
- **THEN** the prompt is approved without waiting for a person

#### Scenario: Remote mode off
- **WHEN** Remote mode is off and a paired phone tries to answer a portal session's prompt
- **THEN** the answer is refused and the prompt stays pending

### Requirement: A portal session's prompt waits until answered
A portal session has no terminal dialog, so its pending prompt SHALL stay open until a person or auto-approve answers it, or the session ends or is stopped. It SHALL NOT be answered by a timeout.

#### Scenario: Unanswered for an hour
- **WHEN** a portal session's prompt is not answered for an hour
- **THEN** it is still pending and can still be answered

#### Scenario: Stopped while waiting
- **WHEN** the user taps Stop while a prompt is pending
- **THEN** the prompt is withdrawn from every surface and the turn ends

## MODIFIED Requirements

### Requirement: Auto-approve is offered only once the relay hook has been seen
The app SHALL offer the auto-approve switch only after at least one prompt has been relayed to it since the backend started, or while a portal session runs, because otherwise no prompt ever reaches the app and auto-approve could never act. Until then no auto-approve switch, button or column SHALL be shown anywhere. Once a prompt has been relayed, the switch SHALL be offered for every live session until the backend restarts.

#### Scenario: No prompt relayed yet
- **WHEN** the backend has started, no session has had a prompt relayed to it, and no portal session runs
- **THEN** the Ledger and the widget show no auto-approve control

#### Scenario: First prompt unlocks every session
- **WHEN** any live session has a prompt relayed to the app
- **THEN** the auto-approve control becomes available for all live sessions, including ones that have
  not had a prompt

#### Scenario: Portal session offers it from the start
- **WHEN** no prompt has been relayed yet and a portal session is running
- **THEN** the auto-approve control is available for that portal session

#### Scenario: Backend restarts
- **WHEN** the backend restarts
- **THEN** the auto-approve control is hidden again until the next prompt is relayed or a portal session runs
