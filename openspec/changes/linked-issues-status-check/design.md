# Design

## Context

See proposal.md for why. `follow_up_issues` has the columns for status, title, reason and time since `linked-issues-store`, and `linked-issues-add-remove` lets only checked hosts, repo paths and numbers into it.

- `RepoCli` runs `git` and `gh` through an injected `run`, with a timeout and no window. Its log records carry the first three words of the command. A `glab api` command would put the server and repo in reach of that rule, so it needs its own.
- `infra` may import only `core` (`api/tests/test_layers.py`). `IssueRef` lives in `core`, so the runner can take it.

What the documentation of the tools says (read 2026-12-25):

- `gh api` has `--hostname`, and `gh` ends with code 4 when it needs a sign-in. GitHub's answer has `state`, `state_reason` (`completed`, `reopened`, `not_planned`, `duplicate` or null) and a `pull_request` key on a pull request.
- `glab api` has `--hostname` and takes the repo path with `%2F`. GitLab's `state` is `opened` or `closed`.
- `GITLAB_TOKEN`, `GITLAB_ACCESS_TOKEN` and `OAUTH_TOKEN` win over the stored sign-in. The documentation says that a token from the environment goes to known servers only, but not since which version.

What the source of the tools says where the documentation is silent (`glab` branch `main` and `gh` branch `trunk`, read 2026-12-25, no release checked):

- `glab auth status --hostname <host>` for a server that is not in its settings says "has not been authenticated with glab" (or "no GitLab instances have been authenticated with glab"), ends with code 1 and contacts no server. For a server it knows it asks that server who the user is. A failure then prints "API call failed: <reason>" and also ends with code 1, for a bad sign-in and for a missing network alike.
- `glab api` prints `glab: <message> (HTTP <code>)` or `glab: HTTP <code>` on standard error and ends with code 1. It needs no repo when `--hostname` is given.
- `gh api` prints `gh: <message> (HTTP <code>)` or `gh: HTTP <code>` and ends with code 1, also for a 401. A failed name lookup prints "error connecting to <host>". Other connection failures print the raw error of the Go library.
- Unknown: the exact words of a failed connection in `glab`. They come from the Go library, such as "dial tcp" or "no such host", and are assumed here.

## Goals / Non-Goals

**Goals:** a check whose length has a bound, whose failures are named, and that cannot be made to send a credential to a pasted address.

**Non-Goals:** the page (changes 5 and 6), checking all follow-ups at once, and the GitLab REST API without `glab`.

## Decisions

### D1. A runner of its own for issues

`infra/issue_cli.py` has `IssueCli(run)`. Its `session().read(ref)` takes an `IssueRef`; the session belongs to one check and remembers each server's sign-in. It returns `IssueRead(state, title)` or `IssueFailure(kind)`, with the kinds `not-found`, `no-cli`, `unreachable` and `failed`. It logs only the tool and the kind.

| Provider | Command |
|---|---|
| GitHub | `gh api --hostname github.com repos/<owner>/<repo>/issues/<n>` |
| GitLab | `glab auth status --hostname <host>`, then `glab api --hostname <host> projects/<path with %2F>/issues/<n>` |

Commands are argument lists, never a shell string. `gh` is always given github.com. An older created issue on another GitHub server gives `no-cli` without a call, because the Ledger supports github.com only.

`glab auth status` runs once per server and check, before any issue is asked for there. Any result other than success stops the check of that server's issues, so without a proven sign-in the server gets no issue request. Its exit code is the same for a missing sign-in and a missing network, so the reason is read from its text by the rules of D3: "authenticated with glab" and HTTP 401 are `no-cli`, a connection failure is `unreachable`, and the rest is `failed`.

### D2. No credential from the environment

`glab` runs with a copy of the environment without `GITLAB_TOKEN`, `GITLAB_ACCESS_TOKEN`, `OAUTH_TOKEN`, `CI_JOB_TOKEN`, `GITLAB_HOST`, `GITLAB_URI`, `GL_HOST`, `GITLAB_API_HOST`, `GITLAB_REPO` and `GITLAB_SUBFOLDER`. Then only the sign-in stored for that very server can be used, whatever the version. A user who only has a token in the environment must run `glab auth login` once per server; the wiki says so.

Both tools also run with prompts, colour, telemetry and update notices off (`GH_PROMPT_DISABLED`, `GH_NO_UPDATE_NOTIFIER`, `NO_PROMPT`, `GLAB_CHECK_UPDATE=false`, `GLAB_SEND_TELEMETRY=false`, `NO_COLOR`), and in no project folder, so that a repo's settings have no say.

### D3. Naming a failure

| What is seen | Kind |
|---|---|
| Program not found; `gh` exit code 4; HTTP 401; "authenticated with glab"; "401 Unauthorized" from `glab auth status` (assumed wording) | `no-cli` |
| HTTP 403, 404 or 410; a `pull_request` key; an answer with another number than the one asked for, which is how a moved issue answers | `not-found` |
| Timeout; "error connecting to", "dial tcp", "no such host", "connection refused", "network is unreachable", "i/o timeout", "context deadline exceeded", "TLS handshake timeout" or "actively refused" | `unreachable` |
| Anything else, an answer that cannot be read included | `failed` |

A code wins over connection words in the same text. The status is found by looking for `HTTP <code>` in the error text, which is read and never kept or logged. A 403 for a rate limit reads as no access; the user can try again.

GitHub `closed` with `state_reason` `not_planned` is `not-planned`; any other `closed`, `duplicate` included, is `closed`, because the design files name no third kind. The title is cut to 300 characters and its control characters are removed.

### D4. The check

`linked_issue_service.check(follow_up_id)` reads the issues, asks for them with at most 4 threads and a timeout of 20 s per command, and then saves all results in one transaction. When every result is `unreachable` it saves nothing.

- A result is written by row id and only where `deleted_at` is null, so an issue removed meanwhile stays removed.
- A failure sets `check_error` and `checked_at` and leaves status and title; a success clears `check_error`.
- `follow_ups.updated_at` does not change, because the follow-up itself did not.
- A second check of the same follow-up while one runs is refused as a conflict.

### D5. The route

`POST /api/follow-ups/{id}/check-issues` answers `{follow_up, reached}`; `reached` is false when nothing was saved for want of a network. It checks `is_local` and runs in a worker thread. With 50 issues and 4 threads the longest wait is about four minutes, and a normal one a few seconds.

Alternative: a job that the page asks about. Rejected, because a follow-up has a few issues, and the user looks at the button meanwhile.

## Risks / Trade-offs

- [The words a tool uses for a connection failure change] → the issue reads as another failure, and the last known status stays; tests hold the words known now.
- [`glab` is not on this PC] → tests use a fake runner; the behaviour of a real `glab` stays unproven until someone with a sign-in tries it, and the result says so.
- [A pasted address of a server inside the network] → it gets no issue request unless `glab` is signed in there. `glab auth status` contacts no server it does not know.
