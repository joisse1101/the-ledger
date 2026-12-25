# Spec Delta

## ADDED Requirements

### Requirement: The trail lists the linked issues
The trail of a follow-up of any kind and status SHALL have a Linked issues section. Each issue SHALL show its host, its repo with the number as a link that opens in a new tab, and its status with an icon and words: Not checked, Open, Closed, Closed as not planned or Couldn't check. Its title SHALL show once a check returned it. The section SHALL say when the issues were checked, or that they were not checked yet. Without linked issues it SHALL say "No linked issues.".

#### Scenario: Not checked
- **WHEN** the trail of a follow-up with two issues that were never checked opens
- **THEN** both read Not checked, without a title, and the section says "Not checked yet"

#### Scenario: Partly closed
- **WHEN** one issue is open and one closed since a check two hours ago
- **THEN** the section says "Checked 2 h ago" and "1 of 2 closed."

#### Scenario: Handover without issues
- **WHEN** the trail of a handover without linked issues opens
- **THEN** it says "No linked issues." and offers Link an issue

### Requirement: Issues are linked and removed on the trail
Link an issue SHALL open a field for one or more links or numbers, which names the repo a number stands for, with Add and Cancel. A refused entry SHALL stay in the field with the reason. Remove SHALL take the issue off, say that nothing changed on GitHub or GitLab, and offer Undo, which puts it back in its place. The Undo SHALL also be offered when no issue is left.

#### Scenario: Added
- **WHEN** the user adds a valid link
- **THEN** the issue is listed as Not checked, the field closes, and the focus is on the new issue

#### Scenario: Refused
- **WHEN** the user adds an issue that is already linked
- **THEN** the entry stays with "is already added."

#### Scenario: Removed and undone
- **WHEN** the user removes an issue and presses Undo
- **THEN** it is back in its place with its last known status

#### Scenario: Last one removed
- **WHEN** the only linked issue is removed
- **THEN** the Undo line and Link an issue show, and Check status does not

### Requirement: Check status is the only thing that starts a check
Check status SHALL check every issue of the follow-up. It SHALL show only when an issue is linked. While it runs the button SHALL say "Checking…" and do nothing when pressed, and the issues SHALL keep their last status. Opening, reloading or refreshing the trail SHALL start no check.

#### Scenario: Checking
- **WHEN** the user presses Check status
- **THEN** the button says "Checking…", and the statuses change when the answer is there

#### Scenario: Page opened
- **WHEN** the trail is opened, reloaded and refreshed
- **THEN** no check is asked for

### Requirement: The trail says why a check failed
An issue that could not be checked SHALL say "Couldn't check" and why. When no server could be reached the section SHALL say "Couldn't reach GitHub or GitLab. The last known statuses are shown." and offer Try again. When the Ledger itself does not answer, the section SHALL say so.

#### Scenario: One failed
- **WHEN** one of two issues was deleted
- **THEN** its row says "No access, or the issue was not found.", and the other shows its status

#### Scenario: Tool not signed in
- **WHEN** the GitHub command-line tool is not signed in
- **THEN** the row says "The GitHub command-line tool is not installed or not signed in."

#### Scenario: No network
- **WHEN** a check reaches no server
- **THEN** the statuses and the time stay, and Try again starts another check

### Requirement: Mark done is offered when every issue is closed
When every linked issue was checked without a failure and is closed, in either way, and the follow-up is not Done, the section SHALL say "All n issues are closed." and offer Mark done and Not now. The action bar's own Mark done SHALL be hidden meanwhile. Nothing SHALL be marked done without that click. Not now SHALL hide the offer until the next check. The offer SHALL NOT show while an issue is unchecked or could not be checked, or after a check that reached no server.

#### Scenario: All closed
- **WHEN** one issue is Closed and the other Closed as not planned
- **THEN** the offer shows, there is one Mark done, and the follow-up keeps its status

#### Scenario: Marked done
- **WHEN** the user presses Mark done in the offer
- **THEN** the follow-up is Done with the usual message and Undo, and the issues keep their status and time

#### Scenario: One could not be checked
- **WHEN** one issue is closed and the other could not be checked
- **THEN** no offer shows

#### Scenario: Already done
- **WHEN** every issue of a Done follow-up is closed
- **THEN** no offer shows

### Requirement: Linked issues can only be read on another device
On another device the trail SHALL show the linked issues with their links, last known statuses, titles and check time, and no button to check, link, remove, undo or mark done.

#### Scenario: Phone in Remote mode
- **WHEN** a signed-in phone opens the trail of a follow-up with two checked issues
- **THEN** it shows both with their status, and none of those buttons

#### Scenario: No linked issues there
- **WHEN** that phone opens the trail of a follow-up without linked issues
- **THEN** the trail has no Linked issues section

### Requirement: The Linked issues section works by keyboard and screen reader
After an action the focus SHALL be on what replaced the control that was used: the Undo after Remove, the issue after Undo or Add, the field after Link an issue, and Check status after Try again or Not now. The result of a check, an addition and a removal SHALL be announced. Each Remove SHALL name its issue.

#### Scenario: Check announced
- **WHEN** a check finds one of two issues closed
- **THEN** "Checked. 1 of 2 closed." is announced and the focus stays on the button

#### Scenario: Removed by keyboard
- **WHEN** the user presses Remove with the keyboard
- **THEN** the focus is on Undo
