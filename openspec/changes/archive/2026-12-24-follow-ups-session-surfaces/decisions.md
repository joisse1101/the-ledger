# Decisions

- take-it-away: What a session shows when it continued its own handover | "Continued in" itself, nothing | nothing | a session that points at itself helps nobody
- take-it-away: The menu after Copy resume command | close, stay open | stay open | the Copied line is the only confirmation, and there is no toast
- take-it-away: Where focus goes after a dialog opened from a menu | the menu item, the "…" button | the "…" button | the item is gone when the menu is closed
- run: Retry of a failed handover lost the user's note and point | store them in a table, keep them in the run's state | keep them in the run's state | they matter only until the next try, and no table has to change
- archive: Which change to archive | the active changes | follow-ups-session-surfaces | named by the run
- archive: Sync the delta specs into the main specs | sync, archive without syncing | sync | run mode syncs without asking
