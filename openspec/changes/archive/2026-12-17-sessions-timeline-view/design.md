## Context

Change 2 serves cards and per-status counts from `GET /api/timeline`; change 3 owns the header, Filters bar and `useSessionFilters`. This change draws the cards. It reads the three Timeline design files and the issue; where they differ the issue wins.

## Decisions

**Bands are computed in the browser (`lib/timeline.ts`).** Now holds cards that are not Completed or Handed over (Working, Working in background, Needs you, Your turn, Unknown). Since you left holds Completed and Handed over cards updated after the last visit. Every other card goes into a day band (Today, Yesterday, then the date), newest first. With no remembered visit there is no Since you left band and no marker.

**Last visit is stored in `localStorage`** (`ledger.timeline.lastVisit`). The previous value is read once when the Timeline opens and kept for the whole visit; the new value is written when the view closes or the page is hidden. So the marker does not move while the user reads.

**Summary strip counts come from the API `counts`**, which ignore the status filter (as the design says) but follow the range, project and Flagged only. The Completed tile adds "since HH:MM" with the count of completed cards newer than the last visit.

**Checkpoints load on demand.** Show checkpoints fetches `GET /api/sessions/{id}/checkpoints` and shows the history oldest first with a Started row (from the first prompt) on top and the latest one marked. A handover is fetched when Read handover is pressed.

**Open session card reuses `SessionDialog`** through the `?session=` URL parameter, as the All list does; the card title opens it too.

## Deviations from the design

- **Quiet is amber, not red.** The issue says nothing is drawn red; the states file draws it red. The issue wins, and `StatusBadge` already does this.
- **Open in terminal, Flag an issue, Resume from handover, Retry and the Result (PR) row are not drawn.** Their features arrive in changes 5, 9, 7, 6 and 8. A button that does nothing would mislead.
- **The "Session notes are off" banner is not built.** No setting says the MCP server is off, so there is nothing to base it on.
- **"Handover failed" is not built.** The handover table has no failed state until change 7; the summary-failed alert (a checkpoint with state `failed`) is built, without Retry.
- **First summary time uses 1 h**, the default; the interval setting arrives with change 6.
- **Group by Project** shows a short notice that the report comes later, instead of the report (change 8).
- **Status filter buttons have no counts** (change 3 built the bar); the summary strip carries the counts.
