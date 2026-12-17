## Context

Manage Sessions today is one page, the All list, with its own search and four multiselects. Changes 4, 8 and 9 add the Timeline, the report and Issues under the same header and need the same filters. Change 2 already defines the filters on `GET /api/timeline`.

## Goals / Non-Goals

**Goals:** the header and view switch, the Filters bar, one shared filter state, status badges on the All list.

**Non-Goals:** the Timeline cards, the Issues list and the report (changes 4, 8, 9); anything below 640 px (the page stays desktop only).

## Decisions

**One hook, URL-backed.** `useSessionFilters()` returns `{view, setView, filters, setFilters, clear}`. State lives in the URL (`view`, `range`, `months`, `project`, `status`, `flagged`, `group`) so a reload or a shared link restores it, like `?session=` already does. Defaults are left out of the URL. `lib/sessionFilters.ts` holds the pure parts (parse, write, `toApiParams`, `summarizeFilters`) so the next changes test and reuse them. `toApiParams(filters, view)` returns exactly the `GET /api/timeline` parameters (`range` or `months`, `project`, `status`, `flagged_only`). Clear resets every filter but keeps the view and Group by (a layout choice, not a filter).

**The All list has no time window.** Range is shown only on Timeline and Issues, and `toApiParams` leaves `range` and `months` out for the All view. Applying a past-week default to "All sessions" would hide older sessions, which the page promises to list. Project, Status and Flagged only apply to it.

**The status of a row comes from the server.** A status needs the live registry and the handover table, so the web cannot compute it for a page of rows. `GET /api/transcripts` takes `range`, `months`, `status`, `flagged_only` and returns `status`, `status_label`, `quiet_minutes` per row, using `timeline.session_status` (the same rule as a Timeline card: not live is Ended, idle with a handover is Handed over). Status and flag lookups run per candidate only when a status or flagged filter is set; otherwise only the page's rows are looked up. An invalid range or status is a 422.

**Badges.** The Status column draws `StatusBadge` for any status but Ended (the design leaves ended rows blank) with "In Terminals" in small text under it. An older backend with no `status` gets the old "Live" pill.

**Filters bar.** Collapsed by default: Filters button (count badge), summary line, Clear (only when something is set), Group by on the Timeline view, search at the right on the All list. The panel is a sibling section opened by the button. Chosen months use a small popover of the last 12 months. The Project list reuses `FilterMultiselect`, fed from the sessions list's own option list.

**Placeholders.** Timeline and Issues render the real bar over an empty panel, so their changes only add content.

## Risks / Trade-offs

Deviation from the Timeline design: Project is a multiselect dropdown, not a button row, because the project list is open-ended. Range "all time" is not offered because the Timeline API has no such range.
