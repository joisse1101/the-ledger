# Decisions

- take-it-away: What happens to Remove flag | keep it, drop it | drop it | the design says a flag records that the point was flagged, and Mark done replaces it
- take-it-away: How Undo is stored | delete the event, mark it undone | mark it undone | the Ledger must remember that the user rejected a pickup
- take-it-away: Does a running turn count as continuing a handover | yes as today, only a new message | only a new message | a turn that is ending would close its own handover
- take-it-away: How to go back after the upgrade | nothing, a copy of the store | a copy next to the store | the upgrade cannot be reversed in place
- take-it-away: The old local API routes | keep both, replace | replace | the page is the only client and ships with the API
- take-it-away: Handovers that never had an issue | skip, make follow-ups | the latest one per session becomes a follow-up | the issue says no handover may be lost, and older ones were replaced by it
- run: what records a pickup | a listener on the live snapshot, a background loop | a background loop | the walkthrough showed that a read, even from another device, recorded a pickup through the listener
- archive: Which change to archive | the active changes | follow-ups-data-model | named by the run
- archive: Sync the delta specs into the main specs | sync, archive without syncing | sync | run mode syncs without asking
