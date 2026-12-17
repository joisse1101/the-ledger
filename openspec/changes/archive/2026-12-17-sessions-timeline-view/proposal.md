## Why

Issue #147 asks for a Timeline in Manage Sessions: one page that shows what every session is doing, why it started, how far it got and when it finished. This change is the fourth of nine. It fills the Timeline panel that change 3 left as a placeholder, using the typed status (change 1), `GET /api/timeline` (change 2) and the shared filters (change 3).

## What Changes

- Replace the Timeline placeholder with the Timeline view: session cards, newest activity first, in the bands Now, Since you left and earlier days.
- Add a summary strip of counts per status (Working, Working in background, Needs you, Handed over, Completed).
- Each card shows the title, the status badge with its Quiet warning, project and branch, why it started (the first prompt), the latest checkpoint, Open session card (the existing session detail dialog) and Show checkpoints, which expands the checkpoint history. A handed-over card shows its handover and a Read handover link.
- Card states from the Timeline states design: working with no summary yet, quiet, summary failed, completed, nothing since you left, no sessions at all, and a filter with no results (with a Clear filters button).
- Remember when the user last looked at the Timeline (in the browser), to draw the "You were last here" marker and the Since you left band.
- Not built here, left to later changes: Open in terminal (5), writing checkpoints and the Retry button (6), Resume from handover (7), the progress report behind Group by Project (8) and Flag an issue (9). Their buttons are not drawn.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `web-dashboard`: the Timeline view.

## Impact

- Web: `components/sessions/` (`TimelineView`, `TimelineCard`, `TimelineSummary`), `lib/timeline.ts`, `api/queries.ts` (`useTimeline`, `useCheckpoints`, `useHandover`), `api/types.ts`, `pages/SessionsPage.tsx`, `styles/sessions.css`.
- Docs: wiki Sessions-Page. No API change.
