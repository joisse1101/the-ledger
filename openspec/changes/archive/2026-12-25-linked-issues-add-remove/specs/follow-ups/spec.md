# Spec Delta

## ADDED Requirements

### Requirement: The user can link existing issues to a follow-up
The user SHALL be able to add one or more existing issues to a follow-up of any kind and status, from this PC only. Several entries SHALL be separated by spaces, commas or line breaks. Each valid entry SHALL be linked. Each refused entry SHALL come back as it was typed, with the reason of the first one. Linking SHALL change neither the status nor the history of the follow-up.

#### Scenario: Several at once
- **WHEN** a GitHub link, a gitlab.com link and a link to a self-hosted GitLab are added together
- **THEN** the follow-up has all three, Not checked, in the order they were typed

#### Scenario: One of two is wrong
- **WHEN** a valid link and `mock-api/45` are added together
- **THEN** the valid one is linked, and `mock-api/45` comes back with "is not an issue link or number."

#### Scenario: Handover
- **WHEN** an issue is added to a Done handover
- **THEN** it is linked and the handover stays Done

#### Scenario: Another device
- **WHEN** a signed-in phone asks to add an issue
- **THEN** the answer is 403 and nothing is linked

### Requirement: Only issue links of GitHub and GitLab are accepted
The Ledger SHALL accept an issue link of github.com, and a GitLab issue link in the form `/-/issues/<n>` or `/-/work_items/<n>` on any server. A server with `gitlab` in its name SHALL also be accepted without the `/-/` part. A query or an anchor after the number SHALL be ignored. Everything else SHALL be refused, among it links to pull requests, merge requests and other GitHub servers, and links that carry a user name or a password.

#### Scenario: Work item link
- **WHEN** `https://gitlab.example.com/bob/mock-api/-/work_items/45` is added
- **THEN** issue 45 of `bob/mock-api` on that server is linked

#### Scenario: Pull request
- **WHEN** a github.com link to a pull request is added
- **THEN** it is refused as not an issue link or number

#### Scenario: Another GitHub server
- **WHEN** an issue link on `github.example.com` is added
- **THEN** it is refused as not an issue link or number

#### Scenario: Address with odd characters
- **WHEN** a link's server or repo holds characters that such names cannot have
- **THEN** it is refused and no command is run with it

### Requirement: A number means the project's own repo
A number, with or without `#`, SHALL mean the issue with that number in the repo of the follow-up's project, on GitHub or GitLab as that repo is. When the project has no repo the Ledger knows as GitHub or GitLab, or more than one, a number SHALL be refused with a request for the full link.

#### Scenario: GitHub project
- **WHEN** `#123` is added to a follow-up of a project whose repo is `alice/mock-app` on github.com
- **THEN** issue 123 of `alice/mock-app` on GitHub is linked

#### Scenario: GitLab project
- **WHEN** `45` is added to a follow-up of a project whose repo is on `gitlab.example.com`
- **THEN** issue 45 of that repo on that server is linked

#### Scenario: No repo
- **WHEN** a number is added to a follow-up of a project without a repo
- **THEN** it is refused with "This project has no GitHub or GitLab repo. Paste the full link instead."

#### Scenario: Two projects of one name
- **WHEN** two known projects have the follow-up's project name and different repos
- **THEN** a number is refused and the full link is asked for

### Requirement: An issue is linked to a follow-up once
Adding an issue that is already linked to the follow-up SHALL be refused with its name and "is already added.". The two GitLab link forms, a number and a link, and different letter case SHALL count as the same issue. The same repo and number on another server SHALL be another issue.

#### Scenario: Both GitLab forms
- **WHEN** issue 45 is linked and its `/-/work_items/45` link is added
- **THEN** it is refused as already added

#### Scenario: Other server
- **WHEN** `bob/mock-api` issue 7 of gitlab.com is linked and issue 7 of the same path on `gitlab.example.com` is added
- **THEN** both are linked

### Requirement: A linked issue can be removed and put back
The user SHALL be able to remove a linked issue from a follow-up of any kind, from this PC only, and to undo that. Removing SHALL change nothing on GitHub or GitLab. Undo SHALL put the issue back in its place with its last known status, title and check time. When the same issue was linked again meanwhile, or the removal was already undone, Undo SHALL be refused as a conflict.

#### Scenario: Undo
- **WHEN** the first of two linked issues is removed and the removal is undone
- **THEN** it is first again, with the status it had

#### Scenario: Linked again meanwhile
- **WHEN** a removed issue is added again and the removal is then undone
- **THEN** the request is refused and the issue is linked once

#### Scenario: Another device
- **WHEN** a signed-in phone asks to remove an issue
- **THEN** the answer is 403 and the issue stays linked

### Requirement: Linking asks no server
Reading pasted text, adding, removing and putting back an issue SHALL send nothing to GitHub, GitLab or any other server, so that they work without a network. Whether the issue exists SHALL NOT be checked then.

#### Scenario: No network
- **WHEN** an issue is added while the PC is offline
- **THEN** it is linked, Not checked
