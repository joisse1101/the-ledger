## MODIFIED Requirements

### Requirement: Row tints follow the session status
A widget row SHALL be tinted by the session's typed status: `needs-you` warm, `your-turn` and `handed-over` green, `working` and `working-in-background` untinted. A row with no readable status SHALL be untinted and show no badge or raw word. A session that is Quiet SHALL get an amber tint and a warning icon. No row SHALL be tinted red because of its status. Each tinted row SHALL carry a small icon and its status word on hover, and a `working-in-background` row SHALL carry the layered icon, not the "bg" pill, which keeps meaning a window-less session kind. The widget SHALL list running sessions only.

#### Scenario: Background shell
- **WHEN** a session's status is `working-in-background`
- **THEN** its row is untinted and shows the layered icon

#### Scenario: Quiet
- **WHEN** a working session has been Quiet for 32 minutes
- **THEN** its row is amber with the warning icon and the hover text "Quiet for 32 min"

#### Scenario: Unknown status
- **WHEN** a session reports a status the Ledger does not list
- **THEN** its row is untinted and shows no status icon, word or raw text
