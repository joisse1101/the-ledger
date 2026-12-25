# Spec Delta

## ADDED Requirements

### Requirement: get_follow_up_trace names the linked issues
The follow-up that `get_follow_up_trace` returns SHALL carry the list of its linked issues, each with its link, whether it is on GitHub or GitLab, its server, repo, number, last known status and check time, and the text form SHALL name each of them. The answer SHALL NOT carry an issue's title, because other people write it. There SHALL be no field with a single link.

#### Scenario: Two linked issues
- **WHEN** a tool asks for a follow-up with two linked issues
- **THEN** it gets a list with both, without their titles

#### Scenario: No linked issue
- **WHEN** a tool asks for a follow-up without linked issues
- **THEN** the list is empty
