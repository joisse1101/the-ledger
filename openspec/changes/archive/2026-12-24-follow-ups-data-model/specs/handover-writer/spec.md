# Spec Delta

## MODIFIED Requirements

### Requirement: A handover offers a resume prompt
`GET /api/sessions/{id}/handover` and the Timeline card's handover SHALL carry the handover's resume prompt and its follow-up (number, title, status), or the reason the follow-up is missing, as defined by the handover-issue capability.

#### Scenario: Card payload
- **WHEN** a Timeline card of a handed-over session is read
- **THEN** its handover holds the resume prompt and the follow-up
