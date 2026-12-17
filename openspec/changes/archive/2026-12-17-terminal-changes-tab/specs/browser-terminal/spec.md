## ADDED Requirements

### Requirement: An open session has Chat and Changes tabs
The open session SHALL offer two tabs, "Chat" and "Changes", on every screen width. "Chat" SHALL show the conversation and the message box. "Changes" SHALL show the files the session has changed. The Changes tab SHALL carry a badge with the number of changed files, left out when that number is zero. A session SHALL open on Chat, except on the desktop width, where it opens on Split.

#### Scenario: Switch to Changes on a phone
- **WHEN** a session has changed three files and the user taps "Changes"
- **THEN** the view shows the file list and the Changes tab's badge reads 3

#### Scenario: Badge hidden without changes
- **WHEN** a session has changed no files
- **THEN** the Changes tab shows no badge

#### Scenario: Leaving a task view
- **WHEN** the user is viewing a background task and taps "Changes"
- **THEN** the page leaves the task view and shows the changes of the session

### Requirement: The Changes tab shows each changed file as a diff
The Changes tab SHALL show a summary line "N files changed, +A -D" ("1 file changed" for one) and, below it, one entry per changed file. Each entry SHALL show the file's path, its added and deleted line counts, whether the change is committed ("Committed" or "Not committed"), and the file's diff with line numbers, added lines marked "+" and deleted lines marked "-". An entry SHALL be open when first shown and the user SHALL be able to close and open it.

#### Scenario: Two files changed
- **WHEN** the session has changed `src/app.py` (3 lines added, 1 deleted, not committed) and `README.md` (2 added, committed)
- **THEN** the summary reads "2 files changed, +5 -1" and each file shows its path, counts, committed label and diff with line numbers

#### Scenario: Close a file
- **WHEN** the user closes an open file entry
- **THEN** its diff is hidden and its path, counts and label stay visible

### Requirement: A file with no diff to show is explained
A changed file that the server reports as binary or too large to show SHALL have its diff replaced by a one-line explanation, and its path, counts and committed label SHALL still show.

#### Scenario: Binary file
- **WHEN** a changed file is reported as binary
- **THEN** its entry shows a one-line "no diff to show" explanation instead of a diff

#### Scenario: Too large
- **WHEN** a changed file's diff is over the server's size cap
- **THEN** its entry shows a one-line explanation that the diff is too large to show

### Requirement: The Changes tab explains an empty or unavailable list
When the session has changed no files the Changes tab SHALL show "No changes yet" and "Files Claude edits will show up here as a diff." When the changes route reports that the session's files are unavailable (`available: false`, for any reason, including a session that has no recorded starting commit), the tab SHALL show "Files unavailable" and no file list. When the route fails for another reason the tab SHALL show a one-sentence error with a "Try again" button.

#### Scenario: No changes yet
- **WHEN** the user opens Changes on a session that has not edited anything
- **THEN** the tab shows "No changes yet" and "Files Claude edits will show up here as a diff."

#### Scenario: Files unavailable
- **WHEN** the changes route answers `available: false` because the session's folder is gone
- **THEN** the tab shows "Files unavailable" and no diffs

#### Scenario: Request failed
- **WHEN** the changes request fails
- **THEN** the tab shows a one-sentence error and "Try again" requests the changes again

### Requirement: Ask Claude from a changed file
Each changed file in the Changes tab SHALL have an "Ask Claude" button while the session accepts messages. Pressing it SHALL switch to Chat (in Split, the message box is already beside the changes) and SHALL put "About <path>: " in the message box with the cursor at its end. A draft already in the box SHALL be kept: the new text is added on a new line after it. The button SHALL NOT show when the session has ended or its message box is replaced by a Resume bar.

#### Scenario: Empty box
- **WHEN** the user presses "Ask Claude" on `src/app.py` with an empty message box
- **THEN** Chat shows and the box holds "About src/app.py: "

#### Scenario: Draft kept
- **WHEN** the box holds "Please also" and the user presses "Ask Claude" on `src/app.py`
- **THEN** the box holds "Please also" followed on a new line by "About src/app.py: "

#### Scenario: Ended session
- **WHEN** the session has ended
- **THEN** the file entries show no "Ask Claude" button

### Requirement: Split shows Chat and Changes side by side on the desktop
On the desktop width (1024 px and wider), a third tab "Split" SHALL show Chat and Changes side by side, with Chat on the left and the Changes column on the right. On narrower widths no Split tab SHALL show, and a session that was in Split when the window narrowed SHALL show Chat.

#### Scenario: Split on a wide window
- **WHEN** the window is 1280 px wide and the user opens a session
- **THEN** the tabs read "Chat", "Split" and "Changes", Split is selected, and the conversation and the changes show together

#### Scenario: Narrow window has no Split
- **WHEN** the window is 800 px wide
- **THEN** only "Chat" and "Changes" show

#### Scenario: Window narrows in Split
- **WHEN** the view is in Split and the window is made narrower than 1024 px
- **THEN** the view shows Chat

### Requirement: The Changes list stays current
While a session is open and not ended, the changed-file list SHALL be refreshed when an edit tool call in the conversation returns its result, when the session goes from Working to Idle, and every 10 seconds while the Changes tab or Split is showing. Opening Changes SHALL show the latest list, not one cached from before. A refresh SHALL NOT close a file entry the user opened or closed.

#### Scenario: Edit appears
- **WHEN** Claude edits a file while the Changes tab is showing
- **THEN** the file appears in the list or its counts update within a few seconds, without the user reloading

#### Scenario: Open entry kept
- **WHEN** the user has closed a file entry and the list refreshes
- **THEN** that entry stays closed

## MODIFIED Requirements

### Requirement: Tool cards expand to show their detail
Each tool call SHALL be shown as a card that names the tool and its main argument, collapsed by default, and that expands to show the full input and result. A shell command that failed SHALL be shown expanded. The card of a file edit (the Edit, MultiEdit and Write tools) SHALL, when expanded, show the edit as a diff with added lines marked "+" and removed lines marked "-" in place of the raw input, and SHALL have a "Review in Changes" button that opens the session's Changes view (the Changes tab, or Split on the desktop width) with that file's entry open. Reading and searching tools SHALL stay collapsed without a diff.

#### Scenario: Expand a tool card
- **WHEN** the user taps a collapsed tool card for a file edit
- **THEN** the card shows the edit as a diff with "+" and "-" marks, its result, and a "Review in Changes" button

#### Scenario: Failed command open by default
- **WHEN** a shell command run by Claude exits with an error
- **THEN** its card is shown expanded with the output

#### Scenario: Review in Changes
- **WHEN** the user presses "Review in Changes" on an edit card for `src/app.py`
- **THEN** the Changes view shows with the `src/app.py` entry open and in view

#### Scenario: Edit tool with an unfamiliar input
- **WHEN** an edit card's input has none of the fields the diff is built from
- **THEN** the card shows the raw input as before and still offers "Review in Changes"
