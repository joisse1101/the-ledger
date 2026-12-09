# release-package Specification

## Purpose

Builds an installable release zip of the Ledger in CI for every pull request and every version tag,
so the user can download any build and install it as the stable copy.

## Requirements

### Requirement: The release zip holds everything the installer needs
The release zip SHALL hold the prebuilt web page, the built widget, the backend's source and
requirements files, the start, stop and install scripts, the shared helper scripts, the hooks and the
gateway files. It SHALL NOT hold tests, dependency folders, git metadata or any user data or state.

#### Scenario: Contents of a build
- **WHEN** a release zip is built
- **THEN** it contains the built page and widget, the backend source and requirements, the scripts, hooks and gateway files, and no tests, dependency folders, `.env`, databases or settings files

### Requirement: The release zip carries a manifest
The release zip SHALL hold a release manifest naming its version, the commit it was built from and
when it was built. A tag build's version SHALL be the tag without its leading `v`. A pull-request
build's version SHALL name the pull request number and the short commit.

#### Scenario: Tag build
- **WHEN** the tag `v1.4.0` is built
- **THEN** the manifest's version is `1.4.0` and its commit is the tagged commit

#### Scenario: Pull-request build
- **WHEN** pull request 98 at commit `425056d` is built
- **THEN** the manifest's version is `pr-98-425056d`

### Requirement: Pull-request builds are downloadable from the run
Every push to a pull request SHALL build a release zip and attach it to that CI run as a
downloadable artifact named after its version. A failed web, widget or packaging build SHALL fail the
run and attach no zip.

#### Scenario: PR pushed
- **WHEN** a commit is pushed to an open pull request
- **THEN** the CI run for it offers a release zip to download

#### Scenario: Build broken
- **WHEN** the web page fails its type-check during the build
- **THEN** the run fails and no zip is attached

### Requirement: Tag builds are published as GitHub releases
Pushing a tag that starts with `v` SHALL build a release zip and publish it as an asset of the
GitHub release for that tag, creating the release when it does not exist.

#### Scenario: New tag
- **WHEN** the user pushes the tag `v1.4.0`
- **THEN** a GitHub release `v1.4.0` exists with the release zip attached

### Requirement: The runtime requirements cover every package the app imports to run
The requirements file that a release install uses SHALL list every third-party package the backend and the terminal session host import at startup. An installed copy SHALL NOT depend on a package that only the development requirements list.

#### Scenario: Installed copy starts a terminal
- **WHEN** the release zip is installed from its requirements file alone and a terminal is started from the portal
- **THEN** the session host starts and the terminal opens, with no missing-module error

#### Scenario: Host imports an unlisted package
- **WHEN** a module the session host imports at startup uses a third-party package that the runtime requirements do not list
- **THEN** the test suite fails and names the package
