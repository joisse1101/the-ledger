# Decisions

- take-it-away: Shared Range and Project filters on Follow-ups | keep, drop | drop | the design shows only the Status and Kind rows
- take-it-away: Keep the old MCP tool name as an alias | alias, rename only | rename only | the tool was marked as proposed
- take-it-away: The "number proposed" mark | draw it, leave it out | leave it out | the numbers exist since change 1
- take-it-away: Parts drawn in these files that later changes build | build now, leave out | leave out | each has its own change and review
- run: Undo after Reopen and Undo link, which the backend could not do | narrow the spec, extend the backend | extend the backend | the design shows Undo after every action
- run: How to know that an undo is the newest step | compare times, mark the action id, a column | a column `is_restorable` | times can be equal, and an id must not carry state
- run: An existing Fix later has no way on the page to get a GitHub issue | add a button, leave it as drawn | leave it as drawn | the design offers it only while flagging, and the route stays
- run: Actions on a Done trail | only Undo as drawn, the same as the row | the same as the row | the spec says the trail offers the row's actions
- archive: Which change to archive | the active changes | follow-ups-list-and-trail | named by the run
- archive: Sync the delta specs into the main specs | sync, archive without syncing | sync | run mode syncs without asking
