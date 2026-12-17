## 1. Data and logic

- [ ] 1.1 Add the Timeline types, `useTimeline`, `useCheckpoints`, `useHandover` to the API layer
- [ ] 1.2 Add `lib/timeline.ts` (bands, last visit, labels, summary tiles) with unit tests

## 2. Components

- [ ] 2.1 Add `TimelineSummary`, `TimelineCard` and `TimelineView`; replace the Timeline placeholder in `SessionsPage`
- [ ] 2.2 Styles for the strip, bands, cards, checkpoint history, handover and the state panels
- [ ] 2.3 Component tests: bands and marker, summary, card states, Show checkpoints, handover, Open session card, empty and no-results states

## 3. Docs and verification

- [ ] 3.1 Update wiki Sessions-Page and the web-dashboard spec; run `python scripts/check_docs.py` and `openspec validate sessions-timeline-view`
- [ ] 3.2 Run the targeted tests and the web build; review against the three design files at 1440 px with ui-reviewer and fix findings
