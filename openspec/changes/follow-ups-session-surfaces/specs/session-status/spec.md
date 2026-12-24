# Spec Delta

## MODIFIED Requirements

### Requirement: Surfaces share one status set
The widget, the Live list, the All sessions list, the Timeline and the Follow-ups view SHALL read the API's typed status and SHALL NOT interpret raw registry words. Each status SHALL have one word and one icon across surfaces, with colour never the only cue.

#### Scenario: Live list
- **WHEN** the Live list shows a session whose raw status is `waiting` for a question
- **THEN** it shows "Asking a question", not the raw word

#### Scenario: Timeline
- **WHEN** a session is Working in background
- **THEN** its Timeline badge shows the same word and icon as the Live list
