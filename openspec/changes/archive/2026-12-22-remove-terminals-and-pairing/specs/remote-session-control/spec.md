# Spec Delta

## ADDED Requirements

### Requirement: Auto-approve is switched only on the PC
The app SHALL let the user switch auto-approve on or off for one live session at a time. While it is
on for a session, a pending permission prompt of that session SHALL be approved by the app without
waiting for a person, as if the user had approved it, and the terminal dialog SHALL go away. Only a
plain permission prompt SHALL be auto-approved: a question from Claude (multiple-choice or free text)
and a plan-approval prompt SHALL NOT be, and SHALL wait for a person exactly as they do with
auto-approve off. A shell command prompt whose command matches a known-dangerous pattern (for
example privilege escalation such as `sudo`, recursive or forced deletion, forced git pushes and
hard resets, piping a download into a shell, disk formatting, or shutdown) SHALL also wait for a
person, as SHALL a shell command prompt whose command text cannot be read. Switching it on SHALL also approve the plain permission prompts that are already
pending for that session. Auto-approve SHALL be off for a session by default, SHALL turn itself off
when the session is no longer live, after 8 hours, and after the app's backend restarts. It SHALL NOT
affect any other session. Only a request from the machine running the app SHALL be able to switch it. Any other
device SHALL be able to see its state but not change it, even with a valid token. Turning Remote mode off SHALL NOT change it.

#### Scenario: Plain permission prompt is approved
- **WHEN** auto-approve is on for a live session and it reaches a tool-permission dialog
- **THEN** the session proceeds with that tool call without any person answering, and the dialog goes
  away

#### Scenario: Question still waits
- **WHEN** auto-approve is on and the session asks a multiple-choice or free-text question
- **THEN** the question stays pending until a person answers it

#### Scenario: Plan approval still waits
- **WHEN** auto-approve is on and the session asks for approval of a plan
- **THEN** the prompt stays pending until a person answers it

#### Scenario: Dangerous command still waits
- **WHEN** auto-approve is on and the session asks permission to run a shell command such as
  `sudo apt install x`, `rm -rf build`, or `git push --force`
- **THEN** the prompt stays pending until a person answers it, and the same session's ordinary
  commands such as `npm test` are still approved automatically

#### Scenario: Unreadable command still waits
- **WHEN** auto-approve is on and a shell command prompt arrives without readable command text
- **THEN** the prompt stays pending until a person answers it

#### Scenario: Prompt already pending when switched on
- **WHEN** a session is waiting on a plain permission prompt and the user switches auto-approve on
  for it
- **THEN** that prompt is approved at once

#### Scenario: Other sessions are unaffected
- **WHEN** auto-approve is on for one session and a different session reaches a permission dialog
- **THEN** the other session's dialog stays pending

#### Scenario: It ends by itself
- **WHEN** a session with auto-approve on is no longer live, 8 hours pass, or the backend restarts
- **THEN** auto-approve is off for that session

#### Scenario: Another device tries to switch it
- **WHEN** a device other than the machine running the app tries to switch auto-approve, with or
  without a valid token, and whether or not Remote mode is ready
- **THEN** it is refused and the state is unchanged

#### Scenario: Remote mode does not end the PC's auto-approve
- **WHEN** the machine running the app switched auto-approve on for a session and Remote mode then
  turns off
- **THEN** auto-approve stays on for that session until one of its own limits ends it

### Requirement: Auto-approved prompts are visible on every device
The app SHALL show, for each live session, whether auto-approve is on, and SHALL show in the session's
control view the most recent prompt it approved automatically (the tool name and when), so the user can
see what was approved on their behalf. Another device SHALL see the state as read-only text with no device name.

#### Scenario: Last auto-approved prompt
- **WHEN** a session with auto-approve on has had a prompt approved automatically
- **THEN** its control view shows the tool name and time of the latest one

#### Scenario: Nothing approved yet
- **WHEN** auto-approve is on but nothing has been approved automatically
- **THEN** no auto-approved line is shown

#### Scenario: Another device sees the state
- **WHEN** auto-approve is on for a session and the page is open on another device
- **THEN** that device sees "Auto-approve on" as read-only text, with no switch and no device name

## REMOVED Requirements

### Requirement: A portal session's prompts reach the app without the relay hook
**Reason**: Portal sessions run only in the removed Terminals section, so no prompt arrives from one.
**Migration**: Permission prompts and questions still arrive through the relay hook.

### Requirement: A portal session's prompt waits until answered
**Reason**: Portal sessions run only in the removed Terminals section, so no prompt arrives from one.
**Migration**: Permission prompts and questions still arrive through the relay hook.

### Requirement: A live session can auto-approve its plain permission prompts
**Reason**: Renamed and reworded because terminals and device pairing are removed.
**Migration**: See the requirement "Auto-approve is switched only on the PC".

### Requirement: Auto-approved prompts are visible
**Reason**: Renamed and reworded because terminals and device pairing are removed.
**Migration**: See the requirement "Auto-approved prompts are visible on every device".
