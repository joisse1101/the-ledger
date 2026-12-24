import { useEffect, useMemo, useState } from "react";
import type {
  ProgressReport,
  ReportCompletedItem,
  ReportOngoingItem,
  ReportSection,
} from "../../api/types";
import { useProgressReport, useTranscripts } from "../../api/queries";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import {
  RANGE_LABELS,
  toApiParams,
  type RangeName,
} from "../../lib/sessionFilters";
import { HintTip } from "../HintTip";
import { CloseIcon } from "../icons";
import { FlagTag } from "./FlagTag";
import { FollowUpLine } from "./FollowUpLine";
import { SessionsFilterBar } from "./SessionsFilterBar";
import { StatusBadge } from "./StatusBadge";
import { useSummariseMissingNotes } from "./SummariseMissingNotes";

/** The next wider range, offered when a range holds no completed task. */
const NEXT_RANGE: Record<RangeName, RangeName | null> = {
  day: "week",
  week: "month",
  month: null,
};
const SVG = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function CompletedLine({
  item,
  noSummary,
  onOpen,
}: {
  item: ReportCompletedItem;
  noSummary: boolean;
  onOpen: (id: string) => void;
}) {
  return (
    <li className="tl-line">
      <span className="tl-when">{item.when}</span>
      <span>
        <button
          type="button"
          className="tl-tlink"
          title="Opens the full session, with its messages. Nothing changes."
          onClick={() => onOpen(item.session_id)}
        >
          {item.title}
        </button>
        {item.status === "handed-over" && (
          <span className="tl-gap">
            <StatusBadge session={{ status: "handed-over", status_label: "Handed over" }} />
          </span>
        )}
        <span className="tl-gap">
          <FlagTag count={item.flag_count} />
        </span>
        {item.why && <span className="tl-note">Why: {item.why}</span>}
        <FollowUpLine links={item.follow_up} seeTrail />
        {noSummary && <span className="tl-note">No summary yet</span>}
      </span>
      <span className="lg-mono">{item.outcome_text}</span>
    </li>
  );
}

function GoingLine({
  item,
  onOpen,
}: {
  item: ReportOngoingItem;
  onOpen: (id: string) => void;
}) {
  return (
    <li className="tl-line is-going">
      <StatusBadge session={item} />
      <span>
        <button
          type="button"
          className="tl-tlink"
          title="Opens the full session, with its messages. Nothing changes."
          onClick={() => onOpen(item.session_id)}
        >
          {item.title}
        </button>
        <span className="tl-gap">
          <FlagTag count={item.flag_count} />
        </span>
        {item.note && <span className="tl-note">{item.note}</span>}
        <FollowUpLine links={item.follow_up} seeTrail />
      </span>
      <span className="tl-end lg-path">{item.git_branch}</span>
    </li>
  );
}

function EmptyCompleted({
  section,
  report,
  rangePhrase,
  nextRange,
  onTryRange,
}: {
  section: ReportSection;
  report: ProgressReport;
  rangePhrase: string;
  nextRange: RangeName | null;
  onTryRange: (range: RangeName) => void;
}) {
  return (
    <div className="lg-empty lg-state tl-empty">
      <svg {...SVG} width={32} height={32}>
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12 3 3 5-6" />
      </svg>
      <h3>No finished tasks in {rangePhrase}</h3>
      <p>
        Nothing in {section.name} finished in {report.range_label}.
        {section.ongoing.length > 0 &&
          ` ${section.ongoing.length === 1 ? "One session is" : `${plural(section.ongoing.length, "session")} are`} still going.`}
      </p>
      {nextRange && (
        <HintTip text="Shows the report for the next wider range.">
{(tipId) => (
<button aria-describedby={tipId}
          type="button"
          className="lg-link"
          onClick={() => onTryRange(nextRange)}
        >
          Try {RANGE_LABELS[nextRange]}
        </button>
)}
</HintTip>
      )}
    </div>
  );
}

function Section({
  section,
  report,
  rangePhrase,
  nextRange,
  missingIds,
  onTryRange,
  onOpen,
}: {
  section: ReportSection;
  report: ProgressReport;
  rangePhrase: string;
  nextRange: RangeName | null;
  missingIds: ReadonlySet<string>;
  onTryRange: (range: RangeName) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <section className="tl-sec" aria-label={section.name}>
      <div className="tl-sec-head">
        <h2>{section.name}</h2>
        <span>
          {section.completed.length} finished · {section.ongoing.length} still
          going
        </span>
      </div>
      {section.completed.length > 0 ? (
        <div>
          <h3 className="tl-sub is-done">
            <svg {...SVG} width={16} height={16}>
              <circle cx="12" cy="12" r="9" />
              <path d="m8 12 3 3 5-6" />
            </svg>
            Finished (Ended or Handed over)
          </h3>
          <ul className="tl-lines">
            {section.completed.map((item) => (
              <CompletedLine
                key={item.session_id}
                item={item}
                noSummary={missingIds.has(item.session_id)}
                onOpen={onOpen}
              />
            ))}
          </ul>
        </div>
      ) : (
        <EmptyCompleted
          section={section}
          report={report}
          rangePhrase={rangePhrase}
          nextRange={nextRange}
          onTryRange={onTryRange}
        />
      )}
      {section.ongoing.length > 0 && (
        <div>
          <h3 className="tl-sub">Still going</h3>
          <ul className="tl-lines">
            {section.ongoing.map((item) => (
              <GoingLine key={item.session_id} item={item} onOpen={onOpen} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The progress report behind Group by Project: the shared Filters bar, a heading with Copy as text, and a
 *  section per project. The text it copies is the server's Markdown, never one written here. */
export function ReportView({
  filterState,
  onOpenSession,
}: {
  filterState: SessionFiltersState;
  onOpenSession: (id: string) => void;
}) {
  const { filters, view } = filterState;
  const projects =
    useTranscripts({ limit: 1 }).data?.pages[0]?.options.projects ?? [];
  const params = toApiParams(filters, view);
  const query = useProgressReport(params);
  const [preview, setPreview] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const report = query.data;
  // A preview belongs to the filters it was copied with.
  const filtersKey = JSON.stringify(params);
  useEffect(() => {
    setPreview(null);
    setCopyFailed(false);
  }, [filtersKey]);
  const copied = report && report.completed_count > 0 ? preview : null;
  const missing = useSummariseMissingNotes(report, params);
  const missingIds = useMemo(
    () => new Set(report?.missing_notes?.session_ids ?? []),
    [report],
  );
  const nextRange = filters.months.length ? null : NEXT_RANGE[filters.range];
  const rangePhrase = filters.months.length ? "the chosen months" : `the ${RANGE_LABELS[filters.range].toLowerCase()}`;


  function copy(text: string) {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopyFailed(false);
        setPreview(text);
      },
      () => setCopyFailed(true),
    );
  }

  return (
    <section aria-label="Progress report">
      <SessionsFilterBar
        view={view}
        filters={filters}
        onChange={filterState.setFilters}
        onClear={filterState.clear}
        projectOptions={projects}
        statusCounts={report?.status_counts}
      />
      <div className="tl-rephead">
        <div>
          <h2>Progress report</h2>
          <p>{report?.range_label ?? ""}</p>
          <p>
            Finished means Ended or Handed over. Sessions still running are listed separately.
          </p>
        </div>
        <div className="tl-copybox">
          <div className="tl-copyrow">
            <HintTip text="Copies the report as Markdown. Paste it where you need it.">
{(tipId) => (
<button
              type="button"
              className="button button-primary"
              disabled={!report || report.completed_count === 0}
              aria-describedby={report && report.completed_count === 0 ? `report-copy-why ${tipId}` : tipId}
              onClick={() => report && copy(report.markdown)}
            >
              <svg {...SVG}>
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15V6a2 2 0 0 1 2-2h9" />
              </svg>
              {copied !== null ? "Copied" : "Copy as text"}
            </button>
)}
</HintTip>
            {missing.button}
          </div>
          {report && report.completed_count === 0 && (
            <p className="tl-mcp" id="report-copy-why">
              Nothing to copy: no finished sessions in this range.
            </p>
          )}
          {missing.notes}
          <p className="tl-mcp">
            Claude can fetch this too: ask for the progress report (Ledger MCP
            tool <span className="lg-mono">get_progress_report</span>)
          </p>
        </div>
      </div>
      {missing.dialog}
      {copyFailed && (
        <p className="lg-hint" role="alert">
          The browser did not allow copying. Select the text in the preview
          instead.
        </p>
      )}
      {query.isError && (
        <p className="lg-empty" role="alert">
          The progress report could not be loaded.
        </p>
      )}
      {query.isPending && (
        <p className="lg-empty">Loading the progress report…</p>
      )}
      {copied !== null && report && (
        <section
          className="tl-toast"
          role="status"
          aria-label="Copied text preview"
        >
          <div className="tl-toast-head">
            <p className="tl-toast-msg">
              <svg {...SVG}>
                <circle cx="12" cy="12" r="9" />
                <path d="m8 12 3 3 5-6" />
              </svg>
              Copied{" "}
              <span>
                {plural(report.completed_count, "line")} as Markdown. Preview:
              </span>
            </p>
            <HintTip text="Closes the preview. The text stays on the clipboard." align="end">
{(tipId) => (
<button aria-describedby={tipId}
              type="button"
              className="icon-button"
              aria-label="Close preview"
              onClick={() => setPreview(null)}
            >
              <CloseIcon />
            </button>
)}
</HintTip>
          </div>
          <pre className="tl-pre">{copied}</pre>
        </section>
      )}
      {report && report.projects.length === 0 && (
        <p className="lg-empty">
          No sessions match these filters.{" "}
          <HintTip text="Returns to the default filters.">
{(tipId) => (
<button aria-describedby={tipId} type="button" className="lg-link" onClick={filterState.clear}>
            Show all sessions
          </button>
)}
</HintTip>
        </p>
      )}
      {report && report.projects.length > 0 && (
        <div className="tl-secs">
          {report.projects.map((section) => (
            <Section
              key={section.name}
              section={section}
              report={report}
              rangePhrase={rangePhrase}
              nextRange={nextRange}
              missingIds={missingIds}
              onTryRange={(range) =>
                filterState.setFilters({ range, months: [] })
              }
              onOpen={onOpenSession}
            />
          ))}
        </div>
      )}
    </section>
  );
}
