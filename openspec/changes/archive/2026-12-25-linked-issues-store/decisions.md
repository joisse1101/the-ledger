# Decisions

- take-it-away: How the API and the MCP tool return several issues | keep `issue_url` beside a list, replace it | replace it | the user chose this in the check message
- take-it-away: What happens to the stored `issue_url` | leave the column unused, drop it | drop it after moving the links | two places for one fact would drift apart
- take-it-away: How to go back after the upgrade | nothing, a copy of the store | a copy next to the store | an older version cannot read the upgraded store
- take-it-away: An older link that is not an issue address | drop it, stop the upgrade, keep it as text | keep it at the end of the note | no link may be lost, and one odd link must not block the store
- take-it-away: Issue titles in the MCP answer | include, leave out | leave out | other people write them, and a tool would hand that text to Claude
- take-it-away: Columns for status and removal | add them when needed, add them now | add them now | SQLite cannot change a CHECK without rebuilding the table
- take-it-away: Order of the seven changes | independent where possible, one chain | one chain | all of them change the same specs, and one branch must hold them
- run: Where the type of a linked issue lives | domain with an exception in the layer test, core | core | storage may import only core, and the guard test should stay as strict as it is
- run: How a moved link is dated | the time of the upgrade, the follow-up's last change | the follow-up's last change | the store kept no time of linking, and this is the closest known one
- archive: Which change to archive | the active changes | linked-issues-store | named by the run
- archive: Sync the delta specs into the main specs | sync, archive without syncing | sync | run mode syncs without asking
