# Spec Delta

## ADDED Requirements

### Requirement: A flag can be saved with linked issues
Flagging a session, a message, a checkpoint or a note as Fix later or Bookmark SHALL accept existing issues to link, saved together with the flag and its follow-up. When one of them is not valid or is given twice, nothing SHALL be saved and the answer SHALL carry the reason. A Fix later SHALL be able to have linked issues and a new GitHub issue at once, with the new one last in the list.

#### Scenario: Bookmark with two issues
- **WHEN** a message is flagged as a bookmark with a GitHub and a GitLab issue
- **THEN** its follow-up has both

#### Scenario: One is not valid
- **WHEN** a note is flagged with a link to a pull request
- **THEN** the request is refused with the reason, and there is no flag and no follow-up

#### Scenario: Linked and created
- **WHEN** a session is flagged as Fix later with one linked issue and a new GitHub issue
- **THEN** its follow-up has the linked issue and then the created one

#### Scenario: GitHub refuses the new issue
- **WHEN** the same is asked for and GitHub does not create the issue
- **THEN** the follow-up is saved with the linked issue, and the answer carries the reason
