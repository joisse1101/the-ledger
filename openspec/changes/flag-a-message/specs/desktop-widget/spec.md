## ADDED Requirements

### Requirement: Widget shows a due reminder
The widget SHALL show one line for a due reminder, with its text, Done and Snooze, and SHALL raise one Windows notification for it, also with Done and Snooze. Done SHALL clear the reminder everywhere. Snooze SHALL offer one hour or tomorrow at 08:00. The widget SHALL read reminders only from this PC's backend.

#### Scenario: Due line
- **WHEN** a reminder becomes due while the widget runs
- **THEN** the widget shows its line and one notification appears

#### Scenario: Done clears
- **WHEN** the user presses Done on the widget line
- **THEN** the line and the Timeline's Due today card both go

#### Scenario: Notified once
- **WHEN** the same due reminder is still due on the next poll
- **THEN** no second notification appears
