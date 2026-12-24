# The Ledger

The Ledger is a dashboard for your local Claude Code sessions and projects.
Use these pages to run it, to learn each screen, or to change the code.

It shows Overview, Sessions (Live and All), and Projects. It is an API-only FastAPI backend (`api/`) plus a React + Vite frontend (`web/`). Another device on the same network can read it through a gateway, behind a shared access token. Terms such as "gateway" and "access token" are explained in the [Glossary](Glossary.md).

> **Edit these pages in the repo (`wiki/`), not on the GitHub wiki.** The wiki is a one-way mirror
> published on every push to `main`; edits made in the browser are overwritten.

## User guide

- [Getting started](user-guide/Getting-Started.md): install, start, open the dashboard, sign in

### Navigating the ledger

- [Overview](user-guide/navigating-the-ledger/Overview.md): counts, time, cost, tokens and working hours across projects
- [Live sessions](user-guide/navigating-the-ledger/Live-Sessions.md): see running sessions, answer a prompt, auto-approve, compact badges
- [All sessions](user-guide/navigating-the-ledger/All-Sessions.md): search, filter, sort, open and delete past sessions
- [Follow-ups](user-guide/navigating-the-ledger/Follow-Ups.md): what you flagged to come back to, where it went and what to do next
- [Projects](user-guide/navigating-the-ledger/Projects.md): browse projects, open their charts, delete one
- [Files](user-guide/navigating-the-ledger/Files.md): move files between the PC and another device
- [Settings](user-guide/navigating-the-ledger/Settings.md): worktree grouping and widget behavior
- [Remote access](user-guide/navigating-the-ledger/Remote-Access.md): open the dashboard from a phone or another computer

Start here to use the dashboard. Each page gives numbered steps for one task.

### Additional services

- [MCP server](user-guide/additional-services/MCP-Server.md): let Claude Code ask the Ledger about your sessions, here or from another device
- [Desktop widget](user-guide/additional-services/Widget.md): floating live-sessions window and break timer
- [Notifications](user-guide/additional-services/Notifications.md): toasts and chimes when a session finishes or needs you

## Contributing

- [Setup and run](contributing/Setup-And-Run.md): install, start, ports, history backup task
- [Install and release](contributing/Install-And-Release.md): the release package, tagging a release, downloading a pull request build
- [Testing](contributing/Testing.md): running the Python and frontend suites
- [Repository layout](contributing/Repository-Layout.md): folders, gitignored state, OpenSpec, how the wiki is organized
- [Coding standards](contributing/Coding-Standards.md): what "human-understandable" means here

### Backend

- [Data layer](contributing/backend/Data-Layer.md): SQLite snapshot, projects, transcripts, live sessions, context
- [History store](contributing/backend/History-Store.md): durable history and the backup script
- [API routes](contributing/backend/API-Routes.md): the route table and server startup
- [Security](contributing/backend/Security.md): access token, local vs. remote, CSRF header
- [Live sessions and prompts](contributing/backend/Live-Sessions-And-Prompts.md): live snapshot, pending decisions, Remote mode
- [Stats and queries](contributing/backend/Stats-And-Queries.md): aggregation and filter/sort modules
- [MCP server](contributing/backend/MCP-Server.md): the `/api/mcp` endpoint, its tools, the message reader, MCP keys
- [Logging](contributing/backend/Logging.md): the log record, the request ID, `log_event`, redaction

### Frontend

- [API layer](contributing/frontend/Api-Layer.md): stack, sign-in token, fetch client, query hooks
- [Shell and theme](contributing/frontend/Shell-And-Theme.md): app shell, viewport classes, theme tokens, local-only Settings page
- [Shared components](contributing/frontend/Shared-Components.md): responsive list, ButtonSelector, ConfirmDialog, formatting
- [Overview page](contributing/frontend/Overview-Page.md): charts and summary stats
- [Sessions page](contributing/frontend/Sessions-Page.md): Live and All pages, dialogs, prompts
- [Follow-ups page](contributing/frontend/Follow-Ups-Page.md): the list, the trail and the actions they share
- [Projects page](contributing/frontend/Projects-Page.md): project list, detail panel, delete
- [Files page](contributing/frontend/Files-Page.md): file-drop page, upload, single-use download links

### Services

- [Gateway](contributing/services/Gateway.md): LAN access through the Nginx container
- [Hooks](contributing/services/Hooks.md): toast hooks, relay hook, scheduled-task scripts
- [Widget](contributing/services/Widget.md): floating live-sessions widget, startup shortcut, process ownership

## Contributor pages

Read these to change the code. Requirements live in `openspec/specs/`, not here.
Docs conventions are in [Coding standards](contributing/Coding-Standards.md).

## About the docs

- [Glossary](Glossary.md)
- [Writing the docs](Writing-The-Docs.md): page kinds, audience, readability rules, glossary and certainty labels
