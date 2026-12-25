# Decisions

- take-it-away: The line "Anyone who can see the repo can see the issue." | drop it as drawn, keep it | keep it | the existing spec asks for it, and the design files show no reason to hide it
- take-it-away: Save without a chosen repo | button off, button on with an error | button on with an error | the design file shows the error on the field after the click
- take-it-away: Does the created issue count as linked in the saved step | yes, no | no | it has its own sentence in the design file
- take-it-away: Added issues when Hand over is chosen | dropped, kept but hidden | kept but hidden | the note is kept through a change of choice too
- run: What the dialog shows while text is read or saved | nothing, field read-only and buttons off | field read-only and buttons off | the design files draw no waiting state, and a second press must not add twice
- run: Words when the Ledger does not answer | the browser's error, own words | "The Ledger could not be reached. Check that it is running, then try again." | the design files have no words for it
- run: Hint while the project's repo is not known yet | wait, ask for full links | ask for full links | a number is offered only when it will work
- run: The repo choice for a project that has no GitHub repo | keep the project chosen, start empty | start empty | the design files draw it empty, and creating a GitHub issue there would fail
- archive: Which change to archive | the active changes | linked-issues-flag-dialog | named by the run
- archive: Sync the delta specs into the main specs | sync, archive without syncing | sync | run mode syncs without asking
