# Spec Delta

## MODIFIED Requirements

### Requirement: The dialog says what was saved and what comes next
After saving, the dialog SHALL say what was saved, how many issues were linked, what to do next, and offer View in Follow-ups and Close. When saving fails it SHALL stay open with the choice, the note and the added issues kept, say why, and offer Try again.

#### Scenario: Saved
- **WHEN** a Fix later is saved
- **THEN** the dialog says it is Waiting, and View in Follow-ups opens it in the list

#### Scenario: Saved with linked issues
- **WHEN** a flag is saved with two linked issues
- **THEN** the dialog says "2 issues are linked." and to open the follow-up to check its issues

#### Scenario: Server does not answer
- **WHEN** saving fails
- **THEN** "Not saved." is shown with the reason, and Try again sends the same choice, note and issues

### Requirement: Fix later can also create a GitHub issue
For a session, message or checkpoint, Fix later SHALL offer to also create a GitHub issue, with a repo to choose and a title and body to check first. The repo SHALL start as the project's own; when the project has none the user SHALL have to choose one. The dialog SHALL say that anyone who can see the repo can see the issue. The result SHALL name the issue, or say why GitHub did not create it and offer Try again.

#### Scenario: Created
- **WHEN** the user presses Save and create GitHub issue
- **THEN** the follow-up is saved, the issue is created in the chosen repo, and the dialog names its number

#### Scenario: GitHub refuses
- **WHEN** the follow-up is saved but the issue is not created
- **THEN** the dialog says both, and Try again creates only the issue

#### Scenario: Project without a repo
- **WHEN** the flagged session's project is not in the list or has no GitHub repo, and the user presses the save button without choosing one
- **THEN** nothing is saved, "Choose a repo." is shown, and the focus is on the repo choice

#### Scenario: Together with linked issues
- **WHEN** a Fix later is saved with one linked issue and a new GitHub issue
- **THEN** the dialog names the created issue and says "1 issue is linked."

## ADDED Requirements

### Requirement: The flag dialog takes existing issues
For Fix later and Bookmark the flag dialog SHALL offer "Link existing issues (optional)", whether a session, message, checkpoint or note is flagged, and SHALL NOT offer it for Hand over. The field SHALL take one or more links or numbers and list each added issue with its host, repo and number and a Remove. Its hint SHALL name the repo a number stands for, or ask for full links when there is none, and say that the status is checked later, only when asked.

#### Scenario: Two issues
- **WHEN** the user adds a GitHub link and a self-hosted GitLab link
- **THEN** both are listed, the GitLab one with its server, and the field is empty

#### Scenario: Bookmark of a note
- **WHEN** a note is flagged as Bookmark
- **THEN** issues can be linked

#### Scenario: Hand over chosen
- **WHEN** the user adds an issue and then chooses Hand over
- **THEN** the field is not shown, and it is back with the issue when Fix later is chosen again

#### Scenario: Removed
- **WHEN** the user presses Remove on an added issue
- **THEN** it leaves the list, and the focus is on the next Remove, or on the field when it was the last

### Requirement: Wrong entries stay in the field
An entry that is not valid or already added SHALL stay in the field, with the reason under it, and the valid ones of the same input SHALL be added. The reason SHALL go when the user types.

#### Scenario: Not an issue
- **WHEN** the user adds `mock-api/45`
- **THEN** it stays in the field with "“mock-api/45” is not an issue link or number. Paste a GitHub or GitLab issue link, or a number such as #123."

#### Scenario: Project without a repo
- **WHEN** the user adds `123` for a project with no known repo
- **THEN** it stays with "This project has no GitHub or GitLab repo. Paste the full link instead."

### Requirement: Text left in the field counts on save
When Save is pressed with text in the field, that text SHALL be added first. When any of it is refused, nothing SHALL be saved, and the focus SHALL be on the field with the reason.

#### Scenario: Valid text
- **WHEN** a valid link is in the field and the user presses Save for later
- **THEN** the follow-up is saved with that issue

#### Scenario: Not valid text
- **WHEN** `mock-api/45` is in the field and the user presses Save for later
- **THEN** nothing is saved and the reason is shown

### Requirement: Linking in the dialog works by keyboard and screen reader
Enter in the field SHALL add its text and SHALL NOT save the flag. The field SHALL be tied to its hint and its reason, each Remove SHALL name its issue, and adding and removing SHALL be announced.

#### Scenario: Enter
- **WHEN** the user types a valid link and presses Enter
- **THEN** it is added, the dialog stays open, and "Added" with the issue and the number of linked issues is announced
