# Proposal

## Why

An installed copy of the Ledger and a source checkout look the same, so you cannot tell which one you are using, or whether a fix is in it, without reinstalling. The backend already reports role, version and commit at `/api/meta`, but the UI shows the version only as a hover tooltip on the brand name, and only for installed copies. GitHub issue 140 asks for it to be visible.

## What Changes

- Settings page: a new first card, "About this copy", with a one-sentence summary and a read-only Version and Commit list. It is worded for three states: installed copy, source checkout, and installed copy whose release file is unreadable.
- Desktop widget More menu: a thin rule and one muted, non-clickable line at the bottom ("Installed" and the version, or "Checkout" and "not versioned"). Hovering it shows the commit. The menu window height counts the new row, with and without the AFK item.
- Wiki pages for the Settings page and the widget are updated.
- No backend change. A checkout has no version or commit, so it shows fixed wording.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dashboard-settings`: adds a requirement for the "About this copy" card.
- `desktop-widget`: adds a requirement for the version line at the bottom of the More menu.

## Impact

- `web/src/pages/SettingsPage.tsx`, its CSS module and `SettingsPage.test.tsx`.
- `widget/src/renderer/menu.html`, `menuApp.ts`, `menu.css`; `widget/src/preload/menu.ts`, `widget/src/shared/types.ts`, `widget/src/shared/ipc.ts`, `widget/src/main/api.ts`, `menuWindow.ts`, `index.ts`; widget tests.
- `wiki/contributing/frontend/Shell-And-Theme.md`, `wiki/user-guide/navigating-the-ledger/Settings.md`, `wiki/contributing/services/Widget.md`.
- Out of scope: showing a checkout's branch or short commit (the backend would have to send it).
