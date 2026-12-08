# Spec Delta

## ADDED Requirements

### Requirement: Scratch sessions count toward their repo's project
A scratch session (one that started in a configured scratch folder, see the dashboard-settings
capability) SHALL be counted under the project of the repo that holds the scratch folder on every
page: Overview figures and charts, Projects charts, both session lists and the Live list. It SHALL
never appear as a project of its own.

#### Scenario: Overview project count
- **WHEN** a repo `eval` has two ordinary sessions and three scratch sessions in
  `eval/.scratch/orders-api`, `eval/.scratch/smoke` and `eval/.scratch/probe-01`
- **THEN** the Overview counts one project, `eval`, with five sessions

#### Scenario: Live session shows its repo
- **WHEN** a session started in `C:/repos/eval/.scratch/smoke` is running
- **THEN** the Live list shows its project as `eval`

### Requirement: A scratch session is its own work stream on the project's charts
On a project's own charts, a scratch session SHALL be grouped under the work stream
`scratch <name>`, where `<name>` is its scratch run. That label SHALL never be merged with a
worktree (`wt <name>`) or a git branch of the same name, and SHALL take precedence over the
session's git branch.

#### Scenario: Scratch run label
- **WHEN** the project `eval` is selected and four of its sessions ran in `eval/.scratch/orders-api`
- **THEN** its work-stream charts show a `scratch orders-api` entry with four sessions

#### Scenario: Same name as a branch
- **WHEN** a project has sessions on the branch `smoke` and sessions in the scratch run `smoke`
- **THEN** the charts show `smoke` and `scratch smoke` as two separate entries

### Requirement: Scratch sessions belong to the project for listing and delete
A Claude Code project entry whose path lies in a scratch folder SHALL NOT be listed on the Projects
page. Selecting a project SHALL include its scratch sessions in its charts, and deleting a project
SHALL also delete its scratch sessions' stored transcripts, which SHALL no longer appear afterwards.

#### Scenario: Scratch path is not a project
- **WHEN** Claude Code's configuration has an entry for `C:/repos/eval/.scratch/smoke`
- **THEN** the Projects page does not list it

#### Scenario: Delete removes scratch sessions
- **WHEN** the user deletes the project `C:/repos/eval`, which has sessions in
  `eval/.scratch/orders-api`
- **THEN** those sessions' transcripts are deleted with the project and no longer appear in any list
