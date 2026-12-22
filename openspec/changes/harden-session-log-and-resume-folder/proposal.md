# Proposal

## Why

PR #169 left four things undone that were not worth blocking the merge (GitHub issue 170). The database accepts any issue status, an unused table remains, Copy resume command loses the folder of a session that moved out of it, and Claude on request has only ever run against fake `claude` and `gh` programs.

## What Changes

- The history store refuses an issue status outside `open`, `handed-over`, `resumed`, `written` and `closed`. An existing store is upgraded in place and keeps its rows; any other stored status becomes `open`.
- The unused `issue_portal_starts` table and its helper functions are removed, and an existing store drops the table at startup.
- Each session's start folder is saved when its transcript is scanned, so Copy resume command keeps it after the session changes directory.
- Copy resume command on a handover issue's view uses the start folder. Today it uses the last folder, which breaks the existing requirement.
- `claude` and `gh` are run for real, once, for Summarise, Write handover, Write an issue and Copy resume command. Each difference from the fakes is fixed or listed.

Not in scope: new features, and any change to the statuses themselves.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `session-log`: the history store itself refuses an unknown issue status, and upgrades a store that holds one.
- `transcript-history`: each preserved session keeps the folder it was started in.
- `web-dashboard`: Copy resume command uses the start folder everywhere it is offered, also after the session left that folder.

## Impact

- Code: `api/app/repositories/db/` (schema, upgrade, scanner, transcript writes), `api/app/repositories/claude_transcripts.py`, `api/app/repositories/session_log_store.py`, `api/app/services/session_log_service.py`, and their tests.
- Data: `history.db` has one table rebuilt, one table dropped and one column added. A version older than this change can still open the upgraded file.
- API and web: no route or field changes.
- External: the real run creates one issue in a private throwaway GitHub repo and uses a small amount of Claude usage.

Wiki pages:

- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/Data-Layer.md
- modified wiki/contributing/backend/API-Routes.md
