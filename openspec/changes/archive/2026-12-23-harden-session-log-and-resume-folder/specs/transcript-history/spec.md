# Spec Delta

## ADDED Requirements

### Requirement: Start folder is retained with each preserved session
The Ledger SHALL save the folder each session was started in when it scans the session's transcript, and SHALL keep it in the durable store. A later change of directory SHALL NOT change it. A session scanned before this was saved SHALL get it at the next scan while its transcript is still on disk.

#### Scenario: Session leaves its start folder
- **WHEN** a session started in one folder later works in a folder outside it
- **THEN** the session still reports the folder it was started in

#### Scenario: Older row with a transcript on disk
- **WHEN** a store written before this change is scanned
- **THEN** the session gets its start folder

#### Scenario: Transcript pruned from disk
- **WHEN** a session has a saved start folder and its transcript is later pruned
- **THEN** the session still reports that folder
