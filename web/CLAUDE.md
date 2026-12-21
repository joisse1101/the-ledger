# web/ — React + Vite frontend

| Working on | Read |
|---|---|
| `web/src/api/` (token, client, queries) | [Frontend: API layer](../wiki/contributing/frontend/Api-Layer.md) |
| Shell, nav, theme, `tokens.css` | [Frontend: shell and theme](../wiki/contributing/frontend/Shell-And-Theme.md) |
| Live and All session pages | [Frontend: sessions page](../wiki/contributing/frontend/Sessions-Page.md) |
| Overview page and charts | [Frontend: overview page](../wiki/contributing/frontend/Overview-Page.md) |
| Projects page | [Frontend: projects page](../wiki/contributing/frontend/Projects-Page.md) |
| Files page, `upload.ts` | [Frontend: files page](../wiki/contributing/frontend/Files-Page.md) |
| Terminals pages, `deviceAuth.ts` | [Frontend: terminals pages](../wiki/contributing/frontend/Terminals-Page.md) |
| `ButtonSelector`, `ConfirmDialog`, `lib/` | [Frontend: shared components](../wiki/contributing/frontend/Shared-Components.md) |
| Test list | [Testing](../wiki/contributing/Testing.md) |

## Local rules

- `npm run build` type-checks (`tsc --noEmit`); run it before calling a change done.
- Colours come from `tokens.css` variables. Migrate an old component when touching it; don't
  rewrite `web/src/styles/` wholesale.
- Breakpoints live in `web/src/lib/breakpoints.ts`; stylesheets use `@media (--narrow)` and friends.
- `web/src/api/types.ts` mirrors the server JSON.
- The API client is `apiFetch`, with relative `/api` paths.
- No E2E harness: verify responsive layout by resizing a real browser.
