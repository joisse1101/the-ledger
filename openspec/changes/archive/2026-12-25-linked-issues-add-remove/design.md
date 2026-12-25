# Design

## Context

See proposal.md for why. Change `linked-issues-store` made the table `follow_up_issues`, the store `linked_issue_store.py`, the type `IssueRef` and the `issues` list in every answer.

- A follow-up keeps the project's name, not its folder. `repo_target_service.list_targets()` gives the known projects with name and folder, and the page already matches a session to them by name.
- `RepoCli.remote_url` reads `origin` with local `git`, and `core/remote_url.web_url` turns it into the repo's https page, without credentials.
- Each flag service saves the flag and its follow-up in one transaction through `insert_follow_up`.

## Goals / Non-Goals

**Goals:** one parser, on the server, for the dialog, the trail and the flag routes; input that is safe to hand to a command-line tool later.

**Non-Goals:** the page (changes 4 to 6), checking whether an issue exists (change 3).

## Decisions

### D1. The parser is pure and strict

`core/linked_issue.py` gets `parse(text, repo, linked)`. It splits on spaces, commas and line breaks and returns the `IssueRef`s found, the entries left over, and the first reason. `repo` is the project's repo or None; `linked` are the refs the follow-up has already. The words are those of the design files:

| Case | Reason |
|---|---|
| Not a link or number, project has a repo | “<entry>” is not an issue link or number. Paste a GitHub or GitLab issue link, or a number such as #123. |
| Not a link or number, no repo | “<entry>” is not an issue link or number. Paste a full GitHub or GitLab issue link. |
| Number, no single repo | This project has no GitHub or GitLab repo. Paste the full link instead. |
| Already linked | <GitHub or GitLab> <label> is already added. |

A link is read with `urllib.parse`, not one pattern: scheme http or https, no user name or password, a host of letters, digits, dots and hyphens with an optional port, path parts of letters, digits, `.`, `_` and `-` that do not start with `-` and are not `.` or `..`, and a number from 1 to 2^31 - 1. A github.com path is exactly `owner/repo/issues/<n>`. The host is lower-cased. `http` is accepted because people paste it, and the shown link is always https.

One request takes at most 4,000 characters, and a follow-up at most 50 linked issues, so that one check stays short.

### D2. The project's repo

`linked_issue_service.repo_of_project(name)` takes the targets of kind `project` with that name, reads each `origin`, and returns a repo only when exactly one distinct repo comes out. github.com is GitHub and a server with `gitlab` in its name is GitLab. Any other server is not known, so a number is refused and the full link, whose `/-/` part shows it is GitLab, is asked for. This reads local git settings only.

Alternative: ask `glab` which servers it knows. Rejected, because linking would then depend on a tool that may be missing.

### D3. Routes

| Route | Body | Answer |
|---|---|---|
| `GET /api/issue-repo?project=<name>` | | `{repo}`: `{provider, label}` or null, for the hint under the field |
| `POST /api/issue-links/read` | `{text, project, linked}` | `{issues, left, error}`; saves nothing. For the flag dialog, where no follow-up exists yet |
| `POST /api/follow-ups/{id}/issues` | `{text}` | `{follow_up, added, left, error}`; `added` holds the ids |
| `DELETE /api/follow-ups/{id}/issues/{issue_id}` | | `{follow_up}` |
| `POST /api/follow-ups/{id}/issues/{issue_id}/restore` | | `{follow_up}` |

All but the `GET` check `is_local` in the route, as every follow-up write does. A refused entry is an answer with `error`, not a 4xx, because the other entries of the same request may have been saved.

The flag bodies get `issue_links`, a list of at most 50 links. They are links and not text, because the dialog has read them already. The server parses each again and refuses the whole request with 422 when one is not valid, since the client is not to be trusted with what is linked.

### D4. Saving with a flag

`NewFollowUp` gets `issues: tuple[IssueRef, ...] = ()`, and `insert_follow_up` writes them in the same transaction. So the four flag paths need no code of their own beyond passing them on, and the created GitHub issue comes after them by its id.

### D5. Remove marks, Restore clears

Remove sets `deleted_at`; Restore clears it. The row keeps its id, so the order and the last known status come back by themselves. The unique index covers rows that are not removed, so a second link of the same issue makes Restore fail, which the service turns into a conflict. Removed rows stay in the store; they are few and small.

These actions write no event. The history of a follow-up says where the work went, and its status is a replay of it; a link changes neither.

## Risks / Trade-offs

- [A self-hosted GitLab without `gitlab` in its name does not take a number] → the reason asks for the full link, which works.
- [A GitHub number may be a pull request, which cannot be seen offline] → the check of change 3 reports it as not found.
- [Two projects share a name] → a number is refused rather than linked to the wrong repo.
