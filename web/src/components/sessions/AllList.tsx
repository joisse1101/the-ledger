import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useLive, useTerminals, useTranscripts } from "../../api/queries";
import { useTerminalAccess } from "../../hooks/useTerminalAccess";
import { isAtLimit, LIMIT_SENTENCE } from "../terminals/useSessionLimit";
import { useResumeFlow } from "./ResumeDialog";
import type { SortDirection, SortField, TranscriptItem } from "../../api/types";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { useViewportClass } from "../../hooks/useViewportClass";
import { formatContext, formatCost, formatCount, formatDateTime, formatText } from "../../lib/format";
import { CostFigure } from "../CostFigure";
import { ResponsiveList } from "../list/ResponsiveList";
import type { ListColumn } from "../list/types";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import { toApiParams } from "../../lib/sessionFilters";
import { FilterMultiselect } from "./FilterMultiselect";
import { SessionsFilterBar } from "./SessionsFilterBar";
import { StatusBadge } from "./StatusBadge";
import { ExpandToggle, ExpanderSpacer, HelperRows, hasHelpers, helperCountSummary } from "./SessionHelperRows";

const columns: ListColumn<TranscriptItem>[] = [
  { key: "project", header: "Project", priority: "high", weight: 7, sortKey: "project", render: (t) => formatText(t.project) },
  { key: "title", header: "Title", priority: "high", weight: 27.5, sortKey: "title", render: (t) => formatText(t.title) },
  {
    key: "updated_at",
    header: "Updated",
    priority: "high",
    weight: 9.5,
    sortKey: "updated_at",
    render: (t) => formatDateTime(t.updated_at),
  },
  {
    key: "message_count",
    header: "Messages",
    priority: "high",
    weight: 5.5,
    align: "end",
    cardPriority: "secondary",
    sortKey: "message_count",
    render: (t) => formatCount(t.message_count),
  },
  {
    key: "cost",
    header: "Cost",
    priority: "high",
    weight: 6.5,
    align: "end",
    cardPriority: "secondary",
    sortKey: "cost",
    render: (t) => (
      <CostFigure
        label={formatCost(t.cost)}
        source={t.cost_source}
        unpricedModels={t.unpriced_models}
        costStateFlagged={t.cost_state_flagged}
      />
    ),
  },
  {
    key: "context",
    header: "Context",
    priority: "high",
    weight: 5.5,
    align: "end",
    sortKey: "context",
    render: (t) => formatContext(t.context),
  },
  {
    key: "model",
    header: "Model",
    priority: "high",
    weight: 8.5,
    cardPriority: "secondary",
    sortKey: "model",
    render: (t) => formatText(t.model),
  },
  {
    key: "git_branch",
    header: "Branch",
    priority: "low",
    weight: 8,
    cardPriority: "secondary",
    sortKey: "git_branch",
    render: (t) => formatText(t.git_branch),
  },
  {
    key: "worktree",
    header: "Worktree",
    priority: "low",
    weight: 8,
    cardPriority: "secondary",
    sortKey: "worktree",
    render: (t) => formatText(t.worktree),
  },
];

/** The row's typed status as a badge (nothing for an ended session, as in the design), with
 *  "In Terminals" under it when the portal runs the session. A backend that sends no `status` gets
 *  the old "Live" pill. */
function StatusCell({ item, inTerminals }: { item: TranscriptItem; inTerminals: boolean }) {
  const typed = item.status !== undefined;
  const showBadge = typed ? item.status !== "ended" : item.live;
  if (!showBadge && !inTerminals) return null;
  return (
    <span className="stcell">
      {showBadge &&
        (typed ? (
          <StatusBadge session={{ status: item.status!, status_label: item.status_label ?? "", quiet_minutes: item.quiet_minutes }} />
        ) : (
          <span className="live-badge">Live</span>
        ))}
      {inTerminals && <span className="sub">In Terminals</span>}
    </span>
  );
}

function liveColumn(inTerminals: (sessionId: string) => boolean): ListColumn<TranscriptItem> {
  return {
    key: "live",
    header: "Status",
    priority: "high",
    weight: 9,
    cardPriority: "hidden",
    render: (t) => <StatusCell item={t} inTerminals={inTerminals(t.session_id)} />,
  };
}

const sortableColumns = columns.filter((column) => column.sortKey);

const PLAY_ICON = <path d="M7 4l13 8-13 8z" />;
const OPEN_ICON = <path d="M7 17L17 7M8 7h9v9" />;

function ActionIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** The row opens the detail panel on a click; the action controls must not also trigger that. */
function stopRowSelect(event: { stopPropagation: () => void }): void {
  event.stopPropagation();
}

/** The Actions column: Resume (the play icon), an open arrow for a session the portal already runs,
 *  or a disabled Resume that says the folder is gone or, at the session limit, gives the limit
 *  sentence as its reason (the folder reason wins when both apply). */
function actionsColumn(
  portalIdOf: (sessionId: string) => string | undefined,
  isFolderGone: (sessionId: string) => boolean,
  onResume: (session: TranscriptItem) => void,
  limitReason: string | null,
): ListColumn<TranscriptItem> {
  return {
    key: "actions",
    header: "Actions",
    priority: "high",
    weight: 5,
    cardPriority: "hidden",
    render: (t) => <span className="act" onClick={stopRowSelect} onKeyDown={stopRowSelect}>{controls(t)}</span>,
  };

  function controls(t: TranscriptItem) {
    const portalId = portalIdOf(t.session_id);
    if (portalId !== undefined) {
      const label = `Open ${t.title} in Terminals`;
      return (
        <Link className="icon-button" to={`/terminals/${encodeURIComponent(portalId)}`} aria-label={label} title={label}>
          <ActionIcon>{OPEN_ICON}</ActionIcon>
        </Link>
      );
    }
    const label = `Resume ${t.title} in Terminals`;
    if (isFolderGone(t.session_id)) {
      return (
        <>
          <button type="button" className="icon-button" disabled aria-label={label} title="Folder is gone">
            <ActionIcon>{PLAY_ICON}</ActionIcon>
          </button>
          <span className="muted act-reason">Folder is gone</span>
        </>
      );
    }
    if (limitReason !== null) {
      return (
        <>
          <button type="button" className="icon-button" disabled aria-label={label} title={limitReason}>
            <ActionIcon>{PLAY_ICON}</ActionIcon>
          </button>
          <span className="muted act-reason">Limit reached</span>
        </>
      );
    }
    return (
      <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => onResume(t)}>
        <ActionIcon>{PLAY_ICON}</ActionIcon>
      </button>
    );
  }
}

export interface AllListProps {
  onSelect: (session: TranscriptItem) => void;
  /** The shared view and filters (Project, Status, Flagged only); the page owns them. */
  filterState: SessionFiltersState;
}

/** The Sessions page's "All" list: debounced search, Project/Version/Branch/Worktree filters, sortable
 *  columns (a "Sort by" select on narrow screens, since cards have no headers), and 50-at-a-time
 *  paging via "Load more". */
export function AllList({ onSelect, filterState }: AllListProps) {
  const { filters } = filterState;
  const viewport = useViewportClass();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [versions, setVersions] = useState<string[]>([]);
  const [branches, setBranches] = useState<string[]>([]);
  const [worktrees, setWorktrees] = useState<string[]>([]);
  const [sortField, setSortField] = useState<SortField>("updated_at");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  // Ids of sessions whose helpers are showing: top-level rows and child sessions alike.
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());

  const query = useMemo(
    () => ({
      q: debouncedSearch.trim() || undefined,
      ...toApiParams(filters, "all"),
      version: versions.length ? versions : undefined,
      branch: branches.length ? branches : undefined,
      worktree: worktrees.length ? worktrees : undefined,
      sort: sortField,
      dir: sortDir,
    }),
    [debouncedSearch, filters, versions, branches, worktrees, sortField, sortDir],
  );

  const transcripts = useTranscripts(query);

  // Resume needs terminal access (the PC, or a paired device). What the page already knows decides
  // each row: a Live item's `terminal_id` means the portal runs it, a Terminals row says whether its
  // folder exists, and a refused Resume remembers the folder is gone. Nothing is asked per row.
  const ready = useTerminalAccess() === "ready";
  const live = useLive({ auto: false, enabled: ready });
  const terminals = useTerminals(ready);
  const [goneIds, setGoneIds] = useState<ReadonlySet<string>>(new Set());
  const resumeFlow = useResumeFlow({ onFolderGone: (id) => setGoneIds((ids) => new Set(ids).add(id)) });
  const portalIds = new Map<string, string>();
  for (const item of live.data?.sessions ?? []) {
    if (item.terminal_id) portalIds.set(item.session_id, item.terminal_id);
  }
  const goneFromList = new Set((terminals.data?.sessions ?? []).filter((r) => !r.folder_exists).map((r) => r.session_id));
  const baseColumns = [...columns, liveColumn((id) => portalIds.has(id))];
  const tableColumns = ready
    ? [
        ...baseColumns,
        actionsColumn(
          (id) => portalIds.get(id),
          (id) => goneIds.has(id) || goneFromList.has(id),
          (t) => resumeFlow.resume({ sessionId: t.session_id, title: t.title, folder: t.project }),
          isAtLimit(terminals.data) ? LIMIT_SENTENCE : null,
        ),
      ]
    : baseColumns;

  const extraSummary = [
    versions.length ? `Version: ${versions.join(", ")}` : "",
    branches.length ? `Branch: ${branches.join(", ")}` : "",
    worktrees.length ? `Worktree: ${worktrees.join(", ")}` : "",
  ].filter(Boolean);

  const pages = transcripts.data?.pages ?? [];
  const rows = pages.flatMap((page) => page.items);
  // A subagent's cost is always an estimate, so showing one needs the note too.
  const hasEstimatedCost = rows.some(
    (row) => row.cost_source === "estimated" || (openIds.has(row.session_id) && row.subagent_count > 0),
  );
  const total = pages[0]?.total ?? 0;
  const options = pages[0]?.options ?? { projects: [], versions: [], branches: [], worktrees: [] };

  const toggleOpen = (sessionId: string) => {
    setOpenIds((ids) => {
      const next = new Set(ids);
      if (!next.delete(sessionId)) next.add(sessionId);
      return next;
    });
  };

  const handleSortChange = (field: string) => {
    if (field === sortField) {
      setSortDir((dir) => (dir === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field as SortField);
      setSortDir("asc");
    }
  };

  return (
    <section aria-label="All sessions">
      <SessionsFilterBar
        view={filterState.view}
        filters={filters}
        onChange={filterState.setFilters}
        onClear={filterState.clear}
        projectOptions={options.projects}
        extraSummary={extraSummary}
        onClearExtras={() => {
          setVersions([]);
          setBranches([]);
          setWorktrees([]);
        }}
        multiselects={
          <>
            <FilterMultiselect label="Version" options={options.versions} selected={versions} onChange={setVersions} />
            <FilterMultiselect label="Branch" options={options.branches} selected={branches} onChange={setBranches} />
            <FilterMultiselect label="Worktree" options={options.worktrees} selected={worktrees} onChange={setWorktrees} />
          </>
        }
        trailing={
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search sessions" title="Search by session ID, last message or prompt"
            aria-label="Search sessions"
            className="field sessions-search fl-search"
          />
        }
      />

      {viewport === "narrow" && (
        <div className="sort-field">
          <label className="sort-field-label">
            Sort by
            <select value={sortField} onChange={(event) => setSortField(event.target.value as SortField)}>
              {sortableColumns.map((column) => (
                <option key={column.sortKey} value={column.sortKey}>
                  {column.header}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="icon-button"
            onClick={() => setSortDir((dir) => (dir === "asc" ? "desc" : "asc"))}
            aria-label={sortDir === "asc" ? "Sort ascending" : "Sort descending"}
          >
            {sortDir === "asc" ? "▲" : "▼"}
          </button>
        </div>
      )}

      <ResponsiveList
        columns={tableColumns}
        rows={rows}
        rowId={(t) => t.session_id}
        onSelect={onSelect}
        emptyMessage={
          <>
            No sessions match these filters.{" "}
            <button
              type="button"
              className="lg-link"
              onClick={() => {
                filterState.clear();
                setVersions([]);
                setBranches([]);
                setWorktrees([]);
              }}
            >
              Show all sessions
            </button>
          </>
        }
        ariaLabel="All sessions"
        sort={{ field: sortField, dir: sortDir, onChange: handleSortChange }}
        rowClassName={(t) => [t.live ? "row-live" : "", openIds.has(t.session_id) ? "row-open" : ""].filter(Boolean).join(" ") || undefined}
        rowBadge={(t) => <StatusCell item={t} inTerminals={portalIds.has(t.session_id)} />}
        selectColumn="title"
        expandedIds={openIds}
        rowLeading={(t) =>
          hasHelpers(t) ? (
            <ExpandToggle label={`Helpers of ${t.title}`} open={openIds.has(t.session_id)} onToggle={() => toggleOpen(t.session_id)} />
          ) : (
            <ExpanderSpacer />
          )
        }
        rowCaption={(t) => (hasHelpers(t) ? <span className="sub">{helperCountSummary(t)}</span> : null)}
        renderSubRows={(t, visibleColumns) => (
          <HelperRows
            columns={visibleColumns}
            session={t}
            depth={0}
            openIds={openIds}
            onToggle={toggleOpen}
            onSelect={onSelect}
          />
        )}
      />

      {ready && (
        <p className="detail-caption">The play icon resumes a session in Terminals; the arrow opens one already there.</p>
      )}
      {hasEstimatedCost && <p className="detail-caption">* Estimated cost.</p>}
      {resumeFlow.dialog}

      {rows.length > 0 && (
        <div className="sessions-load-more">
          <span className="muted">
            Showing {rows.length} of {total}
          </span>
          {transcripts.hasNextPage && (
            <button
              type="button"
              className="button"
              onClick={() => transcripts.fetchNextPage()}
              disabled={transcripts.isFetchingNextPage}
            >
              {transcripts.isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
