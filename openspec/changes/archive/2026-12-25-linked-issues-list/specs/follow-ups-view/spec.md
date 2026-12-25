# Spec Delta

## ADDED Requirements

### Requirement: A row counts its linked issues
A row of a follow-up with linked issues SHALL say how many there are and, once checked, how many are open, closed and could not be checked, and when. Closed as not planned SHALL count as closed. Issues linked after the last check SHALL be counted as not checked. A row without linked issues SHALL show nothing about issues.

#### Scenario: Mixed
- **WHEN** a follow-up's two issues were checked two hours ago, one open and one closed
- **THEN** its row says "2 issues: 1 open, 1 closed · checked 2 h ago"

#### Scenario: Never checked
- **WHEN** a follow-up has one issue that was never checked
- **THEN** its row says "1 issue · not checked yet"

#### Scenario: Added since
- **WHEN** a second issue was linked after a check found the first one closed
- **THEN** the row says "2 issues: 1 closed, 1 not checked" and when the check was

#### Scenario: Nothing linked
- **WHEN** a follow-up has no linked issue
- **THEN** its row has no line about issues and no Check status

### Requirement: A row can check its own issues
A row with linked issues SHALL offer Check status, which checks the issues of that follow-up only. While it runs the button SHALL say "Checking…" and the row SHALL keep its last counts. The list SHALL offer no way to check several follow-ups at once, and showing, filtering or refreshing it SHALL start no check.

#### Scenario: One row
- **WHEN** the user presses Check status on one of three rows with issues
- **THEN** one check is asked for, that row's line changes, and the other two do not

#### Scenario: List shown
- **WHEN** the list is opened, filtered and refreshed
- **THEN** no check is asked for

### Requirement: A row says when a check failed
When some issues could not be checked, the row SHALL count them and link to the trail for the reason. When no server could be reached it SHALL say "Couldn't reach GitHub or GitLab. The last known statuses are shown." and offer Try again.

#### Scenario: One failed
- **WHEN** a check finds one issue closed and cannot check the other
- **THEN** the row says "2 issues: 1 closed, 1 couldn't check" with "See why on the trail", which opens the trail

#### Scenario: No network
- **WHEN** a check from the row reaches no server
- **THEN** the message and Try again show, and the counts and time stay

### Requirement: A row offers Mark done when every issue is closed
A row SHALL offer Mark done and Not now under the same conditions as the trail, with "All n issues are closed.", and SHALL then hide its other Mark done. Mark done SHALL move the row as it always does, with the message and Undo. Not now SHALL hide the offer until the next check.

#### Scenario: All closed
- **WHEN** both issues of a Waiting handover are closed since the last check
- **THEN** its row says "All 2 issues are closed." and shows one Mark done

#### Scenario: Not now
- **WHEN** the user presses Not now
- **THEN** the offer goes, the row's usual Mark done is back, and the focus is on Check status

### Requirement: Issue counts can only be read on another device
On another device a row SHALL show the line with the counts and the check time, and "See why on the trail" when a check failed, and no Check status, Try again, or offer.

#### Scenario: Phone in Remote mode
- **WHEN** a signed-in phone opens the list with a follow-up whose issues are all closed
- **THEN** the row shows the counts and the time, and no button about issues

### Requirement: Checking from a row works by screen reader
The Check status and Try again of a row SHALL name the follow-up, and the result SHALL be announced without moving the focus.

#### Scenario: Result announced
- **WHEN** a check from a row finds both issues closed
- **THEN** "Checked. All 2 issues are closed." is announced and the focus stays on the button
