## MODIFIED Requirements

### Requirement: Permission requests are answered with buttons
When a portal session asks to use a tool, the view SHALL show a permission card with the tool's description above its command or input, and Deny, Allow and "Always allow" controls. The answer SHALL reach the session. "Always allow" SHALL add the rule the session suggests for that tool. The card SHALL be the one raised card in the conversation, with a warning-coloured border. Deny SHALL come first and Allow second, on every screen size, and Allow SHALL be the primary button. "Always allow" SHALL be a quiet link next to the pair on wide screens and under it on a phone, not a third button. A request answered on another screen SHALL show "Answered elsewhere" and its buttons SHALL go away.

#### Scenario: Allow a command
- **WHEN** Claude asks to run `npm test` with the description "Run the unit tests" and the user taps Allow
- **THEN** the card shows "Run the unit tests" above `npm test`, the command runs, and the card shows it was allowed

#### Scenario: Deny a command
- **WHEN** the user taps Deny on a permission card
- **THEN** the command does not run and Claude is told it was denied

#### Scenario: Button order and the quiet link
- **WHEN** a permission card is shown at desktop, tablet or phone width
- **THEN** Deny is before Allow, Allow is the primary button, and "Always allow" is a link-style control that is not styled as a button

#### Scenario: Always allow adds the suggested rule
- **WHEN** the user chooses "Always allow" on the card
- **THEN** the command runs and the rule the session suggests for that tool is added

#### Scenario: Answered on another screen
- **WHEN** the same request is answered in the Live list while this card is open
- **THEN** the card is replaced by the tool name and "Answered elsewhere", and no Deny, Allow or "Always allow" control remains

## ADDED Requirements

### Requirement: The session host SHALL acknowledge each message it accepts from a viewer
A `send` frame from a viewer SHALL carry an id chosen by the viewer. The host SHALL answer with an acknowledgement naming that id once Claude accepted the message, or with an error naming that id when it did not. The host SHALL NOT deliver a message whose id it already accepted; it SHALL acknowledge it again. A `send` frame without an id SHALL still be delivered, unacknowledged.

#### Scenario: An accepted message is acknowledged
- **WHEN** a viewer sends a message with id "m1" and Claude accepts it
- **THEN** the viewer receives an acknowledgement for "m1" and Claude receives the message once

#### Scenario: A message Claude did not accept
- **WHEN** a viewer sends a message with id "m2" and Claude does not accept it
- **THEN** the viewer receives an error naming "m2" and no acknowledgement for it

#### Scenario: A retry is not delivered twice
- **WHEN** a viewer sends the message with id "m1" again after Claude already accepted it
- **THEN** Claude does not receive the message a second time and the viewer receives an acknowledgement for "m1"

#### Scenario: A viewer that sends no id
- **WHEN** a viewer sends a message with no id
- **THEN** Claude receives it and no acknowledgement is sent

### Requirement: A message that is not acknowledged SHALL be shown as not sent, and SHALL be retryable without loss
A sent message SHALL show as pending until acknowledged. When the connection drops, or no acknowledgement arrives in time, the message SHALL stay in the conversation marked "Not sent. The connection dropped." with "Try again" and "Copy text". "Try again" SHALL resend it with the same id; "Copy text" SHALL copy its text. A failed message SHALL NOT show as delivered and SHALL NOT be discarded while the page is open. The text in the message box SHALL NOT be cleared by a failed send.

#### Scenario: The connection drops before the acknowledgement
- **WHEN** the user sends "Yes, commit them with a clear message." and the connection drops before it is acknowledged
- **THEN** the message stays in the conversation with "Not sent. The connection dropped.", "Try again" and "Copy text"

#### Scenario: Try again after the connection returns
- **WHEN** the connection is back and the user taps "Try again" on a not-sent message
- **THEN** the message is sent again with the same id, shown as pending, and shown as sent once acknowledged

#### Scenario: Copy text
- **WHEN** the user taps "Copy text" on a not-sent message
- **THEN** the message's full text is on the clipboard

#### Scenario: The draft is kept
- **WHEN** the user has started typing the next message while an earlier one shows as not sent
- **THEN** the text in the message box is unchanged

#### Scenario: The host reports it could not pass the message on
- **WHEN** the host answers a message with an error naming it
- **THEN** the message is shown as not sent with "Try again" and "Copy text", and the error's reason is shown with it

### Requirement: Permission buttons SHALL be disabled with "Reconnect to answer" while the PC cannot be reached
While the view cannot reach the session, a pending permission card SHALL stay visible, its Deny, Allow and "Always allow" controls SHALL be disabled, and the card SHALL say "Reconnect to answer". When the connection returns, the controls SHALL be enabled again if the request is still pending, or the card SHALL show "Answered elsewhere" if it was answered meanwhile.

#### Scenario: The connection is lost while a card is open
- **WHEN** a permission card is showing and the view loses its connection to the session
- **THEN** the card stays, Deny, Allow and "Always allow" are disabled, and the card says "Reconnect to answer"

#### Scenario: The connection returns with the request still pending
- **WHEN** the connection returns and the request has not been answered
- **THEN** the controls are enabled and "Reconnect to answer" is gone

#### Scenario: The request was answered during the outage
- **WHEN** the connection returns and the request was answered in the Live list meanwhile
- **THEN** the card shows "Answered elsewhere" and has no controls
