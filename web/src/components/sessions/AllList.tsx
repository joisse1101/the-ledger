import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { sessionActions, showsResumeCommand } from "../../lib/sessionActions";
import { ActionsMenu } from "../ActionsMenu";
import { handoverContinue } from "../../lib/continueDialog";
import { ContinueDialog } from "./ContinueDialog";
import { useCopyResume } from "./CopyResumeCommand";
import { FlagDialog } from "./FlagDialog";
import { FlagTag } from "./FlagTag";
import { FollowUpLine } from "./FollowUpLine";
import { SessionPickerDialog } from "./SessionPickerDialog";
import { menuItems } from "./sessionMenu";
import type { ContinueSource } from "../../lib/continueDialog";
import type { FlagSource } from "../../lib/flagDialog";
import { FilterMultiselect } from "./FilterMultiselect";
import { SessionsFilterBar } from "./SessionsFilterBar";
import { StatusBadge } from "./StatusBadge";
import { ExpandToggle, ExpanderSpacer, HelperRows, hasHelpers, helperCountSummary } from "./SessionHelperRows";

const columns: ListColumn<TranscriptItem>[] = [
  { key: "project", header: "Project", priority: "high", weight: 7, sortKey: "project", render: (t) => formatText(t.project) },
  { key: "title", header: "Title", priority: "high", weight: 20.5, sortKey: "title", render: (t) => formatText(t.title) },
  {
    key: "updated_at",
    header: "Updated",
    priority: "high",
    weight: 11,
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
    weight: 6,
    cardPriority: "secondary",
    sortKey: "model",
    render: (t) => formatText(t.model),
  },
  {
    key: "git_branch",
    header: "Branch",
    priority: "low",
    weight: 6,
    cardPriority: "secondary",
    sortKey: "git_branch",
    render: (t) => formatText(t.git_branch),
  },
  {
    key: "worktree",
    header: "Worktree",
    priority: "low",
    weight: 6,
    cardPriority: "secondary",
    sortKey: "worktree",
    render: (t) => formatText(t.worktree),
  },
];

/** The row's status, its flag count and what it means for going on: where the work went, "In your terminal"
 *  while it works and "Folder no longer exists". */
function StatusCell({ item }: { item: TranscriptItem }) {
  return (
    <span className="stcell">
      <Status item={item} />
      <FlagTag count={item.flag_count} />
      <FollowUpLine links={item.follow_up} />
      {!showsResumeCommand(item) && <span className="sub">In your terminal</span>}
      {!item.folder_exists && <span className="sub">Folder no longer exists</span>}
    </span>
  );
}

/** A session with no readable status has no badge. */
function Status({ item }: { item: TranscriptItem }) {
  if (!item.status) return null;
  return <StatusBadge session={{ status: item.status, status_label: item.status_label ?? "", quiet_minutes: item.quiet_minutes }} />;
}

const liveColumn: ListColumn<TranscriptItem> = {
  key: "live",
  header: "Status",
  priority: "high",
  weight: 18,
  cardPriority: "hidden",
  render: (t) => <StatusCell item={t} />,
};

const ESTIMATE_NOTE =
  "* Estimated cost. Subagent costs are always estimates and are already inside their session's cost; child sessions are added in its total.";

const sortableColumns = columns.filter((column) => column.sortKey);

/** What a row's menu opens. Held by the list, not the row: a row redrawn by a poll keeps its dialog. */
type RowDialog =
  | { kind: "continue"; followUp: ContinueSource }
  | { kind: "link"; followUpId: number }
  | { kind: "flag"; source: FlagSource; handOver: boolean };

interface RowHandlers {
  onSelect: (session: TranscriptItem) => void;
  onReadHandover?: (session: TranscriptItem) => void;
  onDialog: (dialog: RowDialog) => void;
}

/** The "…" menu of one row. */
function RowActions({ session, isLocal, onSelect, onReadHandover, onDialog }: { session: TranscriptItem; isLocal: boolean } & RowHandlers) {
  const resume = useCopyResume({ sessionId: session.session_id, folder: session.folder, folderExists: session.folder_exists });
  const { menu } = sessionActions(
    {
      status: session.status,
      live: session.live,
      folder: session.folder,
      folderExists: session.folder_exists,
      handover: session.handover,
      isLocal,
    },
    "row",
  );
  const followUp = handoverContinue(session.handover, session.project);
  const flagSource: FlagSource = {
    type: "session",
    sessionId: session.session_id,
    session: {
      title: session.title,
      project: session.project,
      branch: session.git_branch,
      status: session.status,
      status_label: session.status_label,
    },
  };
  const items = menuItems(menu, resume, {
    continue: () => followUp && onDialog({ kind: "continue", followUp }),
    link: () => followUp && onDialog({ kind: "link", followUpId: followUp.id }),
    "read-handover": () => (onReadHandover ?? onSelect)(session),
    "hand-over": () => onDialog({ kind: "flag", source: flagSource, handOver: true }),
    open: () => onSelect(session),
    flag: () => onDialog({ kind: "flag", source: flagSource, handOver: false }),
  });
  return <ActionsMenu label={`More actions for ${session.title}`} items={items} />;
}

function actionsColumnFor(isLocal: boolean, handlers: RowHandlers): ListColumn<TranscriptItem> {
  return {
    key: "actions",
    header: "Actions",
    priority: "high",
    weight: 8,
    cardPriority: "hidden",
    align: "end",
    render: (t) => <RowActions session={t} isLocal={isLocal} {...handlers} />,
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

  // Flagging, linking and Continue write on the PC only: another device's menu has the reading items.
  const isLocal = useMeta().data?.is_local === true;
  const [dialog, setDialog] = useState<RowDialog | null>(null);
  const [closes, setCloses] = useState(0);
  const closeDialog = useCallback(() => {
    setDialog(null);
    setCloses((count) => count + 1);
  }, []);
  // The row a dialog was opened from may be gone by the close: the list itself then takes the focus.
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const section = sectionRef.current;
    if (closes === 0 || !section || (document.activeElement && document.activeElement !== document.body)) return;
    section.tabIndex = -1;
    section.focus();
  }, [closes]);
  const tableColumns = useMemo(
    () => [...columns, liveColumn, actionsColumnFor(isLocal, { onSelect, onReadHandover, onDialog: setDialog })],
    [isLocal, onSelect, onReadHandover],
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
    <section ref={sectionRef} aria-label="All sessions" className="all-sessions">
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
        // A card is one button, so it shows nothing that is a link.
        rowBadge={(t) => (
          <>
            <Status item={t} />
            <FlagTag count={t.flag_count} />
          </>
        )}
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

      {rows.length > 0 && (
        <div className="sessions-load-more">
          <span className="muted">
            Showing {rows.length} of {total}. Child sessions are listed under the session that started them.
            {hasEstimatedCost && ` ${ESTIMATE_NOTE}`}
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
      {dialog?.kind === "continue" && <ContinueDialog followUp={dialog.followUp} onClose={closeDialog} />}
      {dialog?.kind === "link" && <SessionPickerDialog followUpId={dialog.followUpId} onClose={closeDialog} />}
      {dialog?.kind === "flag" && (
        <FlagDialog source={dialog.source} initialChoice={dialog.handOver ? "handover" : undefined} onClose={closeDialog} />
      )}
    </section>
  );
}
