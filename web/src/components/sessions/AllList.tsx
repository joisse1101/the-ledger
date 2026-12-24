import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useMeta, useTranscripts } from "../../api/queries";
import type { SortDirection, SortField, TranscriptItem } from "../../api/types";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { useViewportClass } from "../../hooks/useViewportClass";
import { formatContext, formatCost, formatCount, formatDateTime, formatText } from "../../lib/format";
import { CostFigure } from "../CostFigure";
import { ResponsiveList } from "../list/ResponsiveList";
import type { ListColumn } from "../list/types";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import { toApiParams } from "../../lib/sessionFilters";
import { CopyResumeCommand, showsResumeCommand } from "./CopyResumeCommand";
import { ContinueButton, handoverContinue } from "./ContinueButton";
import { ContinueDialog } from "./ContinueDialog";
import type { ContinueSource } from "../../lib/continueDialog";
import { FilterMultiselect } from "./FilterMultiselect";
import { SessionsFilterBar } from "./SessionsFilterBar";
import { StatusBadge } from "./StatusBadge";
import { ExpandToggle, ExpanderSpacer, HelperRows, hasHelpers, helperCountSummary } from "./SessionHelperRows";

const columns: ListColumn<TranscriptItem>[] = [
  { key: "project", header: "Project", priority: "high", weight: 7, sortKey: "project", render: (t) => formatText(t.project) },
  { key: "title", header: "Title", priority: "high", weight: 20, sortKey: "title", render: (t) => formatText(t.title) },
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

/** What each row's resume status line says right now ("Resume command copied. ..."), told by the Actions
 *  cell and printed in the Status cell, as the Sessions board draws it. */
const ResumeMessages = createContext<Record<string, string>>({});

const WORKING_NOTE = "No resume command while this session is working.";

/** The row's typed status as a badge, Ended included, with what it means for resuming: "In your terminal"
 *  and no command while it works, "Folder no longer exists", or the copied line. A session with no readable
 *  status shows none. */
function StatusCell({ item }: { item: TranscriptItem }) {
  const messages = useContext(ResumeMessages);
  if (!item.status) return null;
  const working = !showsResumeCommand(item);
  const note = working ? WORKING_NOTE : messages[item.session_id] ?? "";
  return (
    <span className="stcell">
      <StatusBadge session={{ status: item.status, status_label: item.status_label ?? "", quiet_minutes: item.quiet_minutes }} />
      {working && <span className="sub">In your terminal</span>}
      {/* Spoken once, by the Actions cell's own status line. */}
      <span className="rs" aria-hidden="true">
        {note}
      </span>
    </span>
  );
}

const liveColumn: ListColumn<TranscriptItem> = {
  key: "live",
  header: "Status",
  priority: "high",
  weight: 19,
  cardPriority: "hidden",
  render: (t) => <StatusCell item={t} />,
};

const sortableColumns = columns.filter((column) => column.sortKey);

function RowContinue({ session, onContinue }: { session: TranscriptItem; onContinue: (followUp: ContinueSource) => void }) {
  const followUp = session.status === "handed-over" ? handoverContinue(session.handover, session.project) : null;
  return followUp && <ContinueButton compact onPress={() => onContinue(followUp)} />;
}

/** The Actions column: Copy resume command, except on a session that is working, and on a handed-over one
 *  Continue and the Read handover link (it opens the card with the handover showing). */
function actionsColumnFor(
  onMessage: (sessionId: string, message: string) => void,
  onReadHandover?: (session: TranscriptItem) => void,
  onContinue?: (followUp: ContinueSource) => void,
): ListColumn<TranscriptItem> {
  return {
    key: "actions",
    header: "Actions",
    priority: "high",
    weight: 9,
    cardPriority: "hidden",
    render: (t) => (
      <>
        {showsResumeCommand(t) && (
          <CopyResumeCommand
            target={{ sessionId: t.session_id, folder: t.folder, folderExists: t.folder_exists }}
            compact
            onMessage={(message) => onMessage(t.session_id, message)}
          />
        )}
        {onContinue && <RowContinue session={t} onContinue={onContinue} />}
        {t.status === "handed-over" && t.handover && onReadHandover && (
          <button
            type="button"
            className="icon-button"
            aria-label="Read handover"
            title="Read handover"
            onClick={(event) => {
              event.stopPropagation();
              onReadHandover(t);
            }}
          >
            <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 3h9l4 4v14H6z" />
              <path d="M14 3v5h5M9 13h7M9 17h7" />
            </svg>
          </button>
        )}
      </>
    ),
  };
}

export interface AllListProps {
  onSelect: (session: TranscriptItem) => void;
  /** Opens a handed-over session's card with its handover showing. */
  onReadHandover?: (session: TranscriptItem) => void;
  /** The shared view and filters (Project, Status, Flagged only); the page owns them. */
  filterState: SessionFiltersState;
}

/** The Sessions page's "All" list: debounced search, Project/Version/Branch/Worktree filters, sortable
 *  columns (a "Sort by" select on narrow screens, since cards have no headers), and 50-at-a-time
 *  paging via "Load more". */
export function AllList({ onSelect, onReadHandover, filterState }: AllListProps) {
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

  const [resumeMessages, setResumeMessages] = useState<Record<string, string>>({});
  const setResumeMessage = useCallback(
    (sessionId: string, message: string) =>
      setResumeMessages((was) => (was[sessionId] === message ? was : { ...was, [sessionId]: message })),
    [],
  );
  // Continue writes the note file, so it is the PC's own: another device gets no button.
  const isLocal = useMeta().data?.is_local === true;
  // Held by the list, not the row: a row redrawn by a poll keeps its dialog.
  const [continuing, setContinuing] = useState<ContinueSource | null>(null);
  const tableColumns = useMemo(
    () => [...columns, liveColumn, actionsColumnFor(setResumeMessage, onReadHandover, isLocal ? setContinuing : undefined)],
    [setResumeMessage, onReadHandover, isLocal],
  );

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
    <ResumeMessages.Provider value={resumeMessages}>
    <section aria-label="All sessions">
      <SessionsFilterBar
        view={filterState.view}
        filters={filters}
        onChange={filterState.setFilters}
        onClear={filterState.clear}
        projectOptions={options.projects}
        statusCounts={pages[0]?.status_counts}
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
        rowBadge={(t) => <StatusCell item={t} />}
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

      {hasEstimatedCost && <p className="detail-caption">
          * Estimated cost. Subagent costs are always estimates and are already inside their session's cost; child
          sessions are added in its total.
        </p>}

      {rows.length > 0 && (
        <div className="sessions-load-more">
          <span className="muted">
            Showing {rows.length} of {total}. Child sessions are listed under the session that started them.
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
      {continuing && <ContinueDialog followUp={continuing} onClose={() => setContinuing(null)} />}
    </section>
    </ResumeMessages.Provider>
  );
}
