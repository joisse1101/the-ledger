## ADDED Requirements

### Requirement: Flag an issue from a Timeline card
The flag button on a Timeline card SHALL open a dialog with a Tag (Issue found or Bookmark), a note, the session point it links to and a Next step of Start a new session, Write an issue or Just bookmark. The primary button SHALL be disabled until a step is chosen and then read Start session, Create issue or Save bookmark. Cancel SHALL keep no flag.

#### Scenario: Nothing chosen
- **WHEN** the dialog opens
- **THEN** the primary button is disabled and says to choose a next step

#### Scenario: Start a new session
- **WHEN** the user chooses Start a new session, picks a repo and worktree and presses Start session
- **THEN** the flag is saved, a session starts with the shown prompt as its first message, and the dialog says it started

#### Scenario: Write an issue
- **WHEN** the user chooses Write an issue and presses Create issue
- **THEN** the flag is saved, an issue is created in the chosen repo with the shown title and body, and the dialog names the issue

### Requirement: Issues view
The Issues view SHALL list flagged issues under the shared Filters bar with status, repo, where each was found and the sessions that carry it. Selecting one SHALL show a trace of where it was flagged and what happened since. Open SHALL hide resolved issues. Mark resolved SHALL close an issue. The header's Issues count SHALL count issues that are not resolved.

#### Scenario: No open issues
- **WHEN** every issue is resolved and Open is chosen
- **THEN** the view says there are no open issues and offers All

#### Scenario: Per-issue actions
- **WHEN** an issue is not resolved
- **THEN** its row offers Start a session and Write an issue (Write an issue only until it is filed)
