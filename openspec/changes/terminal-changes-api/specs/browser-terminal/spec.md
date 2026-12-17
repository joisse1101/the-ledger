# Spec Delta

## ADDED Requirements

### Requirement: A portal session SHALL record the commit its folder was at when it started
When a portal session starts, whether new or resumed, the app SHALL record the commit that HEAD pointed to in the session's folder. This commit is the baseline for the session's changes. A folder that is not a git work tree, has no commit yet, or fails to answer SHALL leave the baseline empty and SHALL NOT stop the session from starting.

#### Scenario: New session in a git folder
- **WHEN** a session starts in a folder whose HEAD is commit A
- **THEN** the session's baseline is commit A and stays A even after Claude commits

#### Scenario: Resume takes a fresh baseline
- **WHEN** a session is resumed and the folder's HEAD is now commit B
- **THEN** the resumed session's baseline is commit B

#### Scenario: Folder without a baseline
- **WHEN** a session starts in a folder that is not a git work tree or has no commits
- **THEN** the session starts normally with no baseline

### Requirement: A route SHALL list the files a session changed
The app SHALL offer a route that returns, for one portal session, the files changed between its baseline commit and the working tree, staged, unstaged and untracked files included. Each entry SHALL carry the path relative to the folder, lines added, lines deleted, whether the file is binary, and `committed`. A file SHALL be `committed` when it differs between the baseline and the folder's current HEAD. The route SHALL ask for the same caller proof as the other terminal routes.

#### Scenario: Edited and committed file
- **WHEN** Claude edits `a.txt` and commits it, and edits `b.txt` without committing
- **THEN** the list holds both files, `a.txt` with `committed` true and `b.txt` with `committed` false

#### Scenario: New untracked file
- **WHEN** Claude creates `new.txt` that git does not track yet
- **THEN** the list holds `new.txt` with all its lines counted as added and `committed` false

#### Scenario: Binary file
- **WHEN** a changed file is binary
- **THEN** its entry is marked binary and carries no line counts

#### Scenario: Another device without proof
- **WHEN** a device that is not paired, or has not proven its key, asks for the list
- **THEN** the request is refused with 403 and nothing is returned

#### Scenario: Unknown session
- **WHEN** the session id names no portal session
- **THEN** the route answers 404

### Requirement: A route SHALL return one file's diff as numbered lines
The app SHALL offer a route that returns the diff of one changed file from the session's baseline to the working tree. The request SHALL name the file by its path as listed. The server SHALL refuse a path that is not in the session's current changed-file list. The answer SHALL be hunks of lines, each with a kind (context, added or removed), its line number in the old file and in the new file where they exist, and its text.

#### Scenario: Diff of an edit
- **WHEN** a listed file had one line replaced
- **THEN** the answer holds the removed line with its old number, the added line with its new number, and surrounding context lines with both numbers

#### Scenario: Path not in the list
- **WHEN** the request names a path that is not a changed file of that session, including `../` paths and absolute paths
- **THEN** the route answers 404 and reads nothing from disk

#### Scenario: Binary file
- **WHEN** the file is binary
- **THEN** the answer says it is binary and holds no lines

### Requirement: The changes routes SHALL bound their work and keep content out of logs
Each change route SHALL stop git after 5 seconds. The file list SHALL hold at most 200 files and SHALL say when it was cut. One diff SHALL hold at most 2,000 lines and 256 KB and SHALL say when it was cut. The server SHALL NOT write file contents, diffs or full folder paths to its logs; a log line MAY name the folder's last name, counts and timings.

#### Scenario: Too many files
- **WHEN** a session changed 300 files
- **THEN** the list holds 200 entries and `truncated` is true

#### Scenario: Very large diff
- **WHEN** one file's diff is longer than the cap
- **THEN** the answer holds the first lines within the cap and `truncated` is true

#### Scenario: A git call times out
- **WHEN** git does not finish in 5 seconds
- **THEN** the route answers "Files unavailable" with reason `git_failed` and the list of terminal sessions is unaffected

### Requirement: The changes routes SHALL answer "Files unavailable" with a reason
When the changes cannot be read, the routes SHALL answer successfully with `available` false and one reason: `folder_missing` (the session's folder no longer exists), `not_a_repository` (it is not a git work tree), `no_baseline` (no commit was recorded) or `git_failed` (git failed or timed out). They SHALL NOT answer with a server error for these cases.

#### Scenario: Folder removed
- **WHEN** a session's folder has been deleted
- **THEN** the file list answers `available` false with reason `folder_missing`

#### Scenario: Session started before the baseline existed
- **WHEN** a session has no recorded baseline
- **THEN** the file list answers `available` false with reason `no_baseline`

#### Scenario: Ended session still readable
- **WHEN** a session has ended but its folder still exists and the host still holds its record
- **THEN** the routes still return its changes
