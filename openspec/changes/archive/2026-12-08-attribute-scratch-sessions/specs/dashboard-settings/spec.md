# Spec Delta

## ADDED Requirements

### Requirement: One list of scratch folders applies to every repo
The Settings page SHALL show a second list, of scratch folders: paths relative to a repo root that
hold throwaway test or spike runs. It SHALL apply to every repo. A session that started in
`<repo>/<folder>/<name>`, for any folder in the list, SHALL be treated everywhere in the app as a
scratch session named `<name>` of `<repo>`, matched to the outermost repo path that fits.

#### Scenario: Session in a scratch folder counts toward its repo
- **WHEN** `.scratch` is in the list and a session started in `C:/repos/eval/.scratch/orders-api`
- **THEN** it is shown as a scratch session `orders-api` of the project `eval`, and no `orders-api`
  project is shown

#### Scenario: Session that started deeper takes the first folder below the scratch folder
- **WHEN** `.scratch` is in the list and a session started in
  `C:/repos/eval/.scratch/perm-check/cases/ctl-a`
- **THEN** it is shown as a scratch session `perm-check` of the project `eval`

#### Scenario: Scratch folder deleted from disk still counts
- **WHEN** `.scratch` is in the list and a session started in `C:/repos/eval/.scratch/orders-api`,
  a folder that has since been deleted from disk
- **THEN** it is still shown as a scratch session `orders-api` of the project `eval`, placed from the
  working directory its transcript recorded

#### Scenario: Folder not in the list
- **WHEN** `.scratch` is not in the list and a session started in `C:/repos/eval/.scratch/orders-api`
- **THEN** it is not treated as a scratch session

### Requirement: The folder closer to the repo root decides between a worktree and a scratch run
When a session's starting path holds both a listed worktree folder and a listed scratch folder, the
folder that appears first below the repo root SHALL decide whether the session is a worktree
session or a scratch session.

#### Scenario: Scratch run inside a worktree stays a worktree session
- **WHEN** `.trees` is a worktree folder, `.scratch` is a scratch folder, and a session started in
  `C:/repos/eval/.trees/run-1/.scratch/case-a`
- **THEN** it is shown as a session in the worktree `run-1` of the project `eval`

#### Scenario: Worktree folder inside a scratch run stays a scratch session
- **WHEN** `.trees` is a worktree folder, `.scratch` is a scratch folder, and a session started in
  `C:/repos/eval/.scratch/mock-app/.trees/fix`
- **THEN** it is shown as a scratch session `mock-app` of the project `eval`

### Requirement: The scratch-folder list starts with `.scratch`
Until the user first saves the scratch-folder list, it SHALL hold `.scratch`. Unlike the built-in
worktree folder, `.scratch` SHALL be removable, and a saved list, including an empty one, SHALL be
kept as saved.

#### Scenario: Nothing configured yet
- **WHEN** the scratch-folder list has never been saved
- **THEN** it holds only `.scratch`, which has a control to remove it

#### Scenario: Removed default stays removed
- **WHEN** the user removes `.scratch` and the list is saved empty
- **THEN** after a restart the list is still empty and no session is treated as a scratch session

### Requirement: Scratch folders are validated
A scratch folder SHALL be accepted under the same rules as a worktree folder: a non-empty relative
path inside a repo, with no drive letter, leading slash or `.`/`..` segment, backslashes stored as
`/`, outer slashes trimmed, and no duplicate. A folder SHALL NOT be in both lists. A rejected folder
SHALL leave the list unchanged and say why.

#### Scenario: Backslashes are normalised
- **WHEN** the user adds `tools\scratch\` as a scratch folder
- **THEN** the list shows `tools/scratch`

#### Scenario: Folder already a worktree folder
- **WHEN** `.trees` is a worktree folder and the user adds `.trees` as a scratch folder
- **THEN** it is rejected with a message that it is already a worktree folder, and the list is
  unchanged

### Requirement: Saving the scratch-folder list takes effect at once
Saving the scratch-folder list SHALL bring every page's counts and the durable history store in
line with the new list before the save completes, as saving the worktree-folder list does.

#### Scenario: Adding the folder merges fake projects
- **WHEN** sessions started in `C:/repos/eval/.scratch/smoke` show as a project `smoke` and the user
  adds `.scratch`
- **THEN** after the save the Overview no longer shows a `smoke` project and counts those sessions
  under `eval`
