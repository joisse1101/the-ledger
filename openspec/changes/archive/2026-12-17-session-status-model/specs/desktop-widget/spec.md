## MODIFIED Requirements

### Requirement: Rows flag a waiting prompt
A row for a session whose status is `needs-you` SHALL be shown in a distinct highlight colour with a small status icon. The widget SHALL NOT display the prompt's content and SHALL NOT offer to approve, deny or answer an individual prompt. Its only approval-related control is the per-session auto-approve button.

#### Scenario: Prompt is waiting
- **WHEN** a live session has a pending prompt
- **THEN** its row is highlighted and shows no prompt text and no approve, deny or answer controls

#### Scenario: Prompt answered elsewhere
- **WHEN** the prompt is answered in the terminal or the dashboard
- **THEN** the highlight is gone at the next refresh

## ADDED Requirements

### Requirement: Row tints follow the session status
A widget row SHALL be tinted by the session's typed status: `needs-you` warm, `your-turn` and `handed-over` green, `working` and `working-in-background` untinted, `unknown` untinted. A session that is Quiet SHALL get an amber tint and a warning icon. No row SHALL be tinted red because of its status. Each tinted row SHALL carry a small icon and its status word on hover, and a `working-in-background` row SHALL carry the layered icon, not the "bg" pill, which keeps meaning a window-less session kind.

#### Scenario: Background shell
- **WHEN** a session's status is `working-in-background`
- **THEN** its row is untinted and shows the layered icon

#### Scenario: Quiet
- **WHEN** a working session has been Quiet for 32 minutes
- **THEN** its row is amber with the warning icon and the hover text "Quiet for 32 min"

#### Scenario: Unknown status
- **WHEN** a session reports a status the Ledger does not list
- **THEN** its row is untinted and the hover text shows the raw word
