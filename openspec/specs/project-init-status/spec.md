# project-init-status Specification

## Purpose

Shows, for each project on the Projects page, whether its OpenSpec and docs setup still match the current `/jois-init:opsx` and `/jois-init:docs` templates, so the user can see which projects need a re-init without opening them.

## Requirements

### Requirement: Projects list shows OpenSpec and Docs statuses
The Projects list SHALL show, for each project, an OpenSpec column and a Docs column. Each cell SHALL show one of "Up to date", "Outdated", "Not set up", "Unknown", or, when the command does not apply, "No OpenSpec" in the OpenSpec column and "No wiki" in the Docs column.

#### Scenario: Up to date and outdated
- **WHEN** the check reports `up-to-date` for a project's opsx setup and `outdated` for its docs setup
- **THEN** its row shows OpenSpec "Up to date" and Docs "Outdated"

#### Scenario: Init never ran
- **WHEN** the check reports `not-set-up` for a command
- **THEN** that command's cell shows "Not set up"

#### Scenario: Project without openspec or wiki
- **WHEN** the check reports `not-applicable` for opsx and for docs, because the project has no `openspec/` and no `wiki/`
- **THEN** its OpenSpec cell shows "No OpenSpec" and its Docs cell shows "No wiki"

### Requirement: The toolkit's check decides every status
The app SHALL take each status from the read-only check installed with the toolkit in the Claude config folder, and SHALL NOT compare templates itself. It SHALL find the check at a fixed location with no setting. When the check is missing, exits with an error, runs too long or prints output that is not a valid report, that command's status SHALL be Unknown.

#### Scenario: Check not installed
- **WHEN** the toolkit's check is not present on the machine running the app
- **THEN** every OpenSpec and Docs cell shows "Unknown"

#### Scenario: Check fails for one project
- **WHEN** the check exits with an error, times out or prints an unreadable report for one project and command
- **THEN** that cell shows "Unknown" and every other cell shows its own status

### Requirement: Statuses never block or break the Projects page
The Projects list SHALL render without waiting for the statuses, and SHALL show `--` in the OpenSpec and Docs cells until they arrive. When the statuses cannot be read at all, nothing else on the page SHALL change.

#### Scenario: Table renders before statuses
- **WHEN** the user opens the Projects page
- **THEN** every project row is shown immediately, with `--` in OpenSpec and Docs until the statuses load

#### Scenario: Status request fails
- **WHEN** the request for the statuses fails
- **THEN** the OpenSpec and Docs cells show `--`, and the other columns, the repo links and the detail panel still work

### Requirement: Statuses are cached and refreshed on demand
Statuses SHALL be cached for a few minutes so that reloading the page does not run the check again. A manual refresh SHALL discard the cached statuses so that the next read runs the check again.

#### Scenario: Recent statuses are reused
- **WHEN** the user reloads the Projects page shortly after the statuses were read
- **THEN** the same statuses are shown without running the check again

#### Scenario: Manual refresh reruns the check
- **WHEN** the user activates the refresh control, then the statuses are read
- **THEN** the check runs again rather than the cached statuses being reused

### Requirement: Detail panel lists stale and missing blocks
The selected project's detail panel SHALL list, for each command whose status is Outdated, every block the check reports as stale or missing, grouped by command and naming the file, and the YAML section when the check names one. A command with no stale or missing block SHALL list nothing.

#### Scenario: Outdated docs setup
- **WHEN** the check reports `CLAUDE.md` as stale and `openspec/config.yaml` section `rules.tasks` as missing for docs
- **THEN** the panel lists, under Docs, `CLAUDE.md` as stale and `openspec/config.yaml` (`rules.tasks`) as missing

#### Scenario: Up to date setup
- **WHEN** both commands report up to date for the selected project
- **THEN** the panel lists no blocks

### Requirement: Status checks only run in known project folders
The app SHALL run the check only in project folders recorded in Claude Code's configuration, and SHALL NOT accept a path from a request for it. The check and the page SHALL NOT write to any project.

#### Scenario: Request names a path
- **WHEN** a client asks for the statuses
- **THEN** the request carries no path, and the check runs only in the known projects' folders

### Requirement: Statuses show on every device
The OpenSpec and Docs columns and the detail panel's block list SHALL be shown on every device that can open the Projects page, local or remote.

#### Scenario: Remote device
- **WHEN** the Projects page is open on a device that isn't the machine running the app
- **THEN** the OpenSpec and Docs cells and the block list are shown as they are locally
