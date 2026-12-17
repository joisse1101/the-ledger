## 1. API

- [x] 1.1 Add `timeline.session_status` and use it for the card; extend `GET /api/transcripts` with `range`, `months`, `status`, `flagged_only` and per-row status fields; route tests
## 2. Web

- [x] 2.1 Add `lib/sessionFilters.ts` and `hooks/useSessionFilters.ts`, with unit tests
- [x] 2.2 Add `SessionsHeader`, `SessionsFilterBar`, `SessionsViewPlaceholder`; wire `SessionsPage` and `AllList`; status badges in the All list; styles
- [x] 2.3 Tests for the header, the view switch, the Filters bar, Clear and the status column
## 3. Docs and verification

- [x] 3.1 Update wiki Sessions-Page and API-Routes and the specs; run `python scripts/check_docs.py` and `openspec validate sessions-header-filters`
- [x] 3.2 Run the targeted tests and the web build; review the page against `Sessions.html` at 1440 px
