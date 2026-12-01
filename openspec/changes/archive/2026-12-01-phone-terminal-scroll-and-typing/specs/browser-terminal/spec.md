# Spec Delta

## ADDED Requirements

### Requirement: A swipe scrolls a portal terminal on a touch screen
On a touch screen, a vertical swipe on a portal terminal SHALL scroll it as a mouse wheel does on the PC. When the program in the terminal takes mouse input, as Claude Code does, the swipe SHALL reach it as wheel input. Otherwise it SHALL scroll the terminal's own history. A tap SHALL still focus the terminal and SHALL NOT scroll.

#### Scenario: Swipe scrolls Claude Code's conversation
- **WHEN** a phone shows a portal session whose conversation is longer than the screen, and the user swipes down on the terminal
- **THEN** the terminal shows earlier lines of the conversation, and swiping up returns toward the newest lines

#### Scenario: Swipe scrolls the terminal's own history
- **WHEN** the program in a portal terminal does not take mouse input and the terminal holds more lines than fit, and the user swipes down on it
- **THEN** the terminal shows earlier lines from its history

#### Scenario: Tap does not scroll
- **WHEN** the user taps the terminal without moving their finger
- **THEN** the terminal takes focus and the view does not move

### Requirement: The phone's extra keys include Page Up and Page Down
On a narrow screen, the extra-keys row SHALL offer PgUp and PgDn beside its other keys, and SHALL send each as the bytes a terminal sends for that key.

#### Scenario: PgUp scrolls the conversation
- **WHEN** a phone shows a portal session whose conversation is longer than the screen, and the user taps PgUp
- **THEN** the session receives the Page Up key and Claude Code shows earlier lines

#### Scenario: PgDn sends Page Down
- **WHEN** the user taps PgDn
- **THEN** the session receives the Page Down key

### Requirement: A phone can type into a portal terminal through a text box
On a narrow screen, a text box under a portal terminal SHALL let the user type with the device's own keyboard, including its suggestions and corrections. Sending SHALL deliver the box's whole text to the session as typed input and then empty the box. The user SHALL be able to send it with Enter after the text or without Enter. Typing straight into the terminal SHALL still work.

#### Scenario: Send with Enter
- **WHEN** the user types "fix the tests" in the text box and sends it with Enter
- **THEN** the session receives "fix the tests" followed by Enter, and the text box is empty

#### Scenario: Insert without Enter
- **WHEN** the user types "src/" in the text box and sends it without Enter
- **THEN** the session receives "src/" with no Enter after it, and the text box is empty

#### Scenario: Editing in the box does not reach the session
- **WHEN** the user types a word, deletes part of it with Backspace and retypes it before sending
- **THEN** the session receives only the final text, once

#### Scenario: Empty box sends Enter
- **WHEN** the text box is empty and the user sends with Enter
- **THEN** the session receives Enter alone, so a menu choice can be confirmed

#### Scenario: Nothing is sent after the session ends
- **WHEN** the session has exited or the viewer was disconnected
- **THEN** the text box and its send controls are disabled

#### Scenario: Wide screens have no text box
- **WHEN** a portal terminal is shown on a wide screen
- **THEN** no text box is shown
