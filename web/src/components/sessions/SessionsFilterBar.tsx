import { useEffect, useId, useState, type ReactNode } from "react";
import type { StatusCounts } from "../../api/types";
import {
  GROUP_LABELS,
  RANGE_LABELS,
  monthLabel,
  monthName,
  summarizeFilters,
  type GroupBy,
  type RangeName,
  type SessionFilters,
  type SessionsView,
} from "../../lib/sessionFilters";
import { ButtonSelector } from "../ButtonSelector";
import { ChevronDownIcon } from "../icons";
import { FilterMultiselect } from "./FilterMultiselect";
import { StatusFilterRow } from "./StatusFilterRow";

type RangeChoice = RangeName | "months";

const RANGE_OPTIONS: { value: RangeChoice; label: string }[] = [
  { value: "day", label: RANGE_LABELS.day },
  { value: "week", label: RANGE_LABELS.week },
  { value: "month", label: RANGE_LABELS.month },
  { value: "months", label: "Months" },
];
const GROUP_OPTIONS = (Object.keys(GROUP_LABELS) as GroupBy[]).map((value) => ({ value, label: GROUP_LABELS[value] }));

const FILTER_ICON = <path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" />;
const FLAG_ICON = <path d="M5 21V4m0 0h11l-2 4 2 4H5" />;

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="16"
      height="16"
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

interface MonthsPickerProps {
  months: string[];
  onChange: (months: string[]) => void;
  onClose: () => void;
}

const YEAR_MONTHS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

/** A small popover to tick the months the Timeline and the report cover. It shows one year at a time with
 *  Previous and Next year; months not yet reached cannot be ticked, and Done waits for a first month. */
function MonthsPicker({ months, onChange, onClose }: MonthsPickerProps) {
  const today = new Date();
  const latest = today.getFullYear();
  const [year, setYear] = useState(months.length ? Math.min(latest, Number(months[months.length - 1].slice(0, 4))) : latest);
  const toggle = (month: string) =>
    onChange(months.includes(month) ? months.filter((m) => m !== month) : [...months, month].sort());
  const reached = (month: string) => Number(month.slice(0, 4)) < latest || Number(month.slice(5)) <= today.getMonth() + 1;

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div className="fl-pop" role="dialog" aria-label="Choose months">
      <h2>Choose months</h2>
      <p>Tick one or more months. The report and the timeline cover all of them.</p>
      <fieldset className="fl-months">
        <legend>
          <button type="button" className="lg-link" aria-label="Previous year" onClick={() => setYear(year - 1)}>
            ‹
          </button>
          <span>{year}</span>
          <button
            type="button"
            className="lg-link"
            aria-label="Next year"
            disabled={year >= latest}
            onClick={() => setYear(year + 1)}
          >
            ›
          </button>
        </legend>
        {YEAR_MONTHS.map((number) => {
          const month = `${year}-${number}`;
          return (
            <label key={month} className="fl-month">
              <input type="checkbox" checked={months.includes(month)} disabled={!reached(month)} onChange={() => toggle(month)} />
              <span>{monthName(month)}</span>
            </label>
          );
        })}
      </fieldset>
      {months.length === 0 && (
        <p className="fl-pop-why">Tick at least one month, then press Done. You can tick several, for example Nov and Dec.</p>
      )}
      <div className="fl-pop-foot">
        <span role="status">{months.length === 1 ? "1 month chosen" : `${months.length} months chosen`}</span>
        <div className="fl-pop-acts">
          <button type="button" className="lg-link" onClick={() => onChange([])}>
            Clear
          </button>
          <button type="button" className="button" disabled={months.length === 0} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export interface SessionsFilterBarProps {
  view: SessionsView;
  filters: SessionFilters;
  onChange: (patch: Partial<SessionFilters>) => void;
  /** Resets the shared filters; the view's own extra filters reset through `onClearExtras`. */
  onClear: () => void;
  /** Every project the sessions have, for the Project list. */
  projectOptions: string[];
  /** The filters only this view has, worded for the summary (for example "Branch: main"). */
  extraSummary?: string[];
  onClearExtras?: () => void;
  /** More multiselects for the filter panel, drawn after Project. */
  multiselects?: ReactNode;
  /** Sessions per Status option for the Status row (All sessions, Timeline, Report); the Issues view has no such row. */
  statusCounts?: StatusCounts;
  /** Sits at the right of the bar (the All sessions search box). */
  trailing?: ReactNode;
}

/**
 * The collapsed Filters bar shared by every view: a Filters button with a count, a one-line summary,
 * Clear, and (on the Timeline) Group by, which stays visible while the panel is closed. The panel
 * holds Range (the Timeline and Issues only: the All list has no time window), Project and Flagged
 * only. The Status row sits beside the button, outside the panel (not on Issues, which has its own chips).
 */
export function SessionsFilterBar({
  view,
  filters,
  onChange,
  onClear,
  projectOptions,
  extraSummary = [],
  onClearExtras,
  multiselects,
  statusCounts,
  trailing,
}: SessionsFilterBarProps) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const panelId = useId();
  const summary = summarizeFilters(filters, view, extraSummary);
  const rangeValue: RangeChoice = filters.months.length || picking ? "months" : filters.range;

  const clear = () => {
    onClear();
    onClearExtras?.();
    setPicking(false);
  };

  const chooseRange = (choice: RangeChoice) => {
    if (choice === "months") {
      setPicking(true);
      return;
    }
    setPicking(false);
    onChange({ range: choice, months: [] });
  };

  return (
    <div className="fl-wrap">
      <div className="fl-bar">
        <div className="fl-left">
          <button
            type="button"
            className="fl-btn"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((was) => !was)}
          >
            <Icon>{FILTER_ICON}</Icon>
            Filters
            {summary.count > 0 && (
              <span className="lgcount" aria-label={`${summary.count} filters set`}>
                {summary.count}
              </span>
            )}
            <span className="fl-chev">
              <ChevronDownIcon />
            </span>
          </button>
          <span className="fl-sum" role="status">
            {summary.text}
          </span>
          {summary.count > 0 && (
            <button type="button" className="lg-link" onClick={clear}>
              Clear
            </button>
          )}
        </div>
        {view !== "followups" && (
          <StatusFilterRow value={filters.status} onChange={(status) => onChange({ status })} counts={statusCounts} />
        )}
        {view === "timeline" && (
          <div className="fl-group">
            <span className="fl-label">Group by</span>
            <ButtonSelector
              label="Group by"
              hideLabel
              options={GROUP_OPTIONS}
              value={filters.groupBy}
              onChange={(groupBy) => onChange({ groupBy })}
            />
          </div>
        )}
        {trailing}
      </div>
      {open && (
        <section className="fl-panel" id={panelId} aria-label="Filters">
          {view !== "all" && (
            <div className="fl-field fl-range">
              <ButtonSelector
                label="Range"
                options={RANGE_OPTIONS}
                value={rangeValue}
                onChange={chooseRange}
              />
              {filters.months.length > 0 && !picking && (
                <button type="button" className="lg-link" onClick={() => setPicking(true)}>
                  {filters.months.map(monthLabel).join(", ")}: change
                </button>
              )}
              {picking && (
                <MonthsPicker
                  months={filters.months}
                  onChange={(months) => onChange({ months })}
                  onClose={() => setPicking(false)}
                />
              )}
            </div>
          )}
          <div className="fl-field">
            <div className="filter-multiselect-container">
              <FilterMultiselect
                label="Project"
                options={projectOptions}
                selected={filters.projects}
                onChange={(projects) => onChange({ projects })}
              />
              {multiselects}
            </div>
          </div>
          <div className="fl-field fl-flagged">
            <button
              type="button"
              className="lg-toggle"
              aria-pressed={filters.flaggedOnly}
              onClick={() => onChange({ flaggedOnly: !filters.flaggedOnly })}
            >
              <Icon>{FLAG_ICON}</Icon>
              Flagged only
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
