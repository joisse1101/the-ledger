## Context

The Timeline cards already hold every field a report line needs (title, why, project, branch, status, update time). The report reuses `session_log_service.get_timeline` so the report and the Timeline never disagree about which sessions are in range.

## Decisions

**Completed means Ended or Handed over.** Everything else is ongoing and appears only when `include_ongoing` is set. The Status filter narrows the cards first (so Status "Ongoing" gives a report of only still-going sessions).

**Markdown is written once, in `domain/progress_report.py`.** Times use the server's local zone (tests pass UTC). The route and the MCP tool return the same function's output; the web copies `markdown` as given.

**Outcome is the pull request of the session's branch.** `gh pr list --head <branch> --state all` in the session's folder. A merged PR wins over open, open over closed. Default branches (main, master) and sessions without a branch have no outcome, as a PR "from main" says nothing about the task. Lookups run in a small thread pool, are cached 5 minutes (60 s after a failure) and are capped per report; sessions past the cap show no outcome. A signed-out or missing `gh` gives no outcome, never an error.

**Group by Time is not a report.** The renderer takes `group_by` (`project` default, `time` for one flat list) for MCP-free callers, but the page only offers the project grouping through the existing Group by control.

## Deviations

- **No release lookup.** Only the pull request is looked up; the issue's "(PR or release)" is met by the PR. A release needs a tag-to-PR mapping that `gh pr list --head` does not give.
- **Report filters follow the shared Filters bar**, so the bar's Status and Flagged only also narrow the report.
- **No-months state** reuses the existing months picker, which keeps the previous range until a month is ticked (the URL has no months until then).
