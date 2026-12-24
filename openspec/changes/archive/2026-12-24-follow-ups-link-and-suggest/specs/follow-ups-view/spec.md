# Spec Delta

## ADDED Requirements

### Requirement: A suggestion is a question on the row and the trail
A follow-up with a suggestion SHALL show "Continued in X?" with a link to X, `Yes, link it` and `No, keep waiting`. The row SHALL link to the reason, and the trail SHALL show it in words. After a no the view SHALL say the suggestion was removed and offer Undo. The tooltip of Mark done SHALL say that it also links X.

#### Scenario: Why this match
- **WHEN** the user presses Why this match on a row
- **THEN** the trail opens and says why, with when X started and the shared file's name

#### Scenario: After a no
- **WHEN** the user presses `No, keep waiting`
- **THEN** the row says "Suggestion removed. Still Waiting." with Undo

### Requirement: The session picker links any session
`I continued this in…` SHALL open a picker with recent sessions, those of the same project first, each with its project and time, and a search by title and project over every session. Link this session SHALL stay off until one is chosen, and SHALL then say what happens to the follow-up. The session the follow-up came from SHALL be listed for a Fix later or a Bookmark, and not for a handover.

#### Scenario: Chosen for a handover
- **WHEN** a session is chosen for a handover
- **THEN** the button says that it links the session and moves the handover to Done

#### Scenario: Nothing found
- **WHEN** no session matches the search
- **THEN** the picker names the search and offers Clear search

#### Scenario: Session deleted meanwhile
- **WHEN** the chosen session no longer exists
- **THEN** the picker says nothing changed and offers the list again
