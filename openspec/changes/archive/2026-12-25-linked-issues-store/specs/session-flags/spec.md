# Spec Delta

## MODIFIED Requirements

### Requirement: A GitHub issue comes after the follow-up
Creating a GitHub issue for a Fix later SHALL happen only when the user asks for it, after the follow-up is saved. The created issue SHALL join the follow-up's linked issues. When GitHub refuses, the follow-up SHALL stay without that issue and the answer SHALL carry the reason. A follow-up that already has linked issues SHALL accept another one.

#### Scenario: GitHub refuses
- **WHEN** a message is flagged with a GitHub issue and the GitHub CLI fails
- **THEN** the flag and its follow-up exist, there is no link, and the reason is returned

#### Scenario: Retry
- **WHEN** the issue is asked for again and GitHub accepts
- **THEN** the same follow-up gets the link

#### Scenario: Second issue
- **WHEN** a follow-up with a linked issue asks for a GitHub issue and GitHub accepts
- **THEN** the follow-up has both issues
