# Spec Delta

## ADDED Requirements

### Requirement: The Sessions notice leads to Follow-ups
The desktop-only notice of the Sessions page SHALL be headed "Manage Sessions other than Follow-ups is desktop only" and SHALL link to Follow-ups as well as to the Live sessions page.

#### Scenario: Opening the Timeline on a phone
- **WHEN** the address of the Timeline is opened at 390 px wide
- **THEN** the notice shows with that heading, and Open Follow-ups opens the Follow-ups view

## MODIFIED Requirements

### Requirement: Projects and Sessions are desktop only
On narrow viewports the Projects and Sessions pages SHALL NOT be shown, except the Follow-ups view. Opening either by address SHALL show a notice with the heading "<Page> is desktop only", the text "Reopen this page on a desktop to view it.", and a link back to the Live sessions page, and the page itself SHALL NOT load its data. On medium and wide viewports both pages SHALL be shown as before.

#### Scenario: Opening Projects on a phone
- **WHEN** the address of the Projects page is opened at 390 px wide
- **THEN** the notice "Projects is desktop only" is shown with the text and the link back to Live sessions, and no project list is requested

#### Scenario: Following the link back
- **WHEN** the user activates the link back to Live sessions on the notice
- **THEN** the Live sessions page is shown

#### Scenario: Widening the window
- **WHEN** a window showing the notice on the Sessions address is widened to 1024 px
- **THEN** the Sessions page is shown in place of the notice, without a reload

#### Scenario: Tablet width keeps the pages
- **WHEN** the Sessions page is opened at 700 px wide
- **THEN** the Sessions page is shown, not the notice

#### Scenario: Follow-ups on a phone
- **WHEN** the address of the Follow-ups view is opened at 390 px wide
- **THEN** the view is shown, not the notice
