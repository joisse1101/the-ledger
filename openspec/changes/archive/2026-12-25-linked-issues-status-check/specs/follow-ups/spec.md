# Spec Delta

## ADDED Requirements

### Requirement: Linked issues are checked only when the user asks
The Ledger SHALL ask GitHub or GitLab for the status of linked issues only when the user asks for a check of one follow-up, from this PC. One check SHALL cover every linked issue of that follow-up and of no other. Nothing else SHALL start a check: not reading, listing, linking, refreshing, a timer or a tool.

#### Scenario: Check
- **WHEN** the user checks a follow-up with a GitHub and a GitLab issue
- **THEN** both are asked for once, and no issue of another follow-up is

#### Scenario: Everything else
- **WHEN** follow-ups are listed, opened, changed and refreshed
- **THEN** no request for an issue's status is made

#### Scenario: Another device
- **WHEN** a signed-in phone asks for a check
- **THEN** the answer is 403 and no server is asked

#### Scenario: Nothing linked
- **WHEN** a check is asked for on a follow-up without linked issues
- **THEN** the request is refused as invalid

### Requirement: A check saves each issue's status, title and time
A check SHALL save for each issue its status, its title and the time of the check, and they SHALL be shown until the next check. The status SHALL be Open, Closed, or on GitHub also Closed as not planned. Changing the follow-up's own status, by Mark done, Reopen or Undo, SHALL change none of them.

#### Scenario: One open, one closed
- **WHEN** a check finds one issue open and one closed
- **THEN** both statuses, titles and the time are saved and returned

#### Scenario: Not planned
- **WHEN** GitHub says an issue was closed as not planned
- **THEN** its status is Closed as not planned

#### Scenario: Marked done afterwards
- **WHEN** a checked follow-up is marked done and that is undone
- **THEN** its issues have the same status and check time as before

#### Scenario: Removed during the check
- **WHEN** an issue is removed while the check runs
- **THEN** it stays removed, and the others are saved

### Requirement: One issue can fail without the others
When an issue cannot be checked, the others SHALL still be checked and saved. The failed one SHALL carry the reason and keep its last known status and title. The reasons SHALL tell apart: no access or not found; the command-line tool missing or not signed in; the server could not be reached; and any other failure.

#### Scenario: No access
- **WHEN** one of two issues was deleted or cannot be read by the signed-in user
- **THEN** it carries that reason, and the other one's status is saved

#### Scenario: Tool missing
- **WHEN** the GitLab command-line tool is not installed or not signed in to the issue's server
- **THEN** that issue says so, and the GitHub issues are checked

#### Scenario: Number of a pull request
- **WHEN** a linked GitHub number turns out to be a pull request
- **THEN** that issue carries the reason not found

#### Scenario: Checked again
- **WHEN** a later check of the failed issue works
- **THEN** its status is saved and the reason is gone

### Requirement: Without a network the last known statuses stay
When none of the issues could be checked because no server could be reached, the check SHALL save nothing, SHALL say so, and the last known statuses and check times SHALL stay as they were.

#### Scenario: Offline
- **WHEN** the PC has no network and a follow-up checked two hours ago is checked
- **THEN** the answer says that no server was reached, and the statuses and the time are those of two hours ago

### Requirement: A check contacts only servers the user is signed in to
A check SHALL contact a GitLab server only when the GitLab command-line tool is signed in to that server, and SHALL never send it a credential of another server. The server, repo and number of a link SHALL be passed as separate values, never through a command shell. Log records SHALL NOT contain an issue's link, title, server or repo, or the error text of a tool.

#### Scenario: Unknown server
- **WHEN** an issue on a server the tool is not signed in to is checked
- **THEN** the issue says that the tool is not installed or not signed in, and no issue is asked for on that server

#### Scenario: Token meant for another server
- **WHEN** a GitLab token is set in the environment of the Ledger and an issue on another server is checked
- **THEN** that token is not used

#### Scenario: Failure in the log
- **WHEN** a check fails
- **THEN** the log names the follow-up, the tool and the kind of failure, and nothing of the issue
