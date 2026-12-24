// The filter state of Manage Sessions, shared by every view (All sessions, Timeline, Follow-ups) and the
// progress report. The names and values match the query parameters of `GET /api/timeline`
// (`range`, `months`, `project`, `status`, `flagged_only`), so one object feeds both lists.

export type SessionsView = "all" | "timeline" | "followups";
export type RangeName = "day" | "week" | "month";
export type StatusFilter = "all" | "ongoing" | "handed-over" | "ended";
export type GroupBy = "time" | "project";

export interface SessionFilters {
  /** The window of "past day/week/month"; ignored while `months` has entries. */
  range: RangeName;
  /** Chosen months as `YYYY-MM`, oldest first. When set they replace `range`. */
  months: string[];
  projects: string[];
  status: StatusFilter;
  flaggedOnly: boolean;
  groupBy: GroupBy;
}

export const VIEWS: readonly SessionsView[] = ["all", "timeline", "followups"];
/** Older links name the Follow-ups view by what it was before. */
const VIEW_ALIASES: Record<string, SessionsView> = { issues: "followups" };
export const RANGE_LABELS: Record<RangeName, string> = { day: "Past day", week: "Past week", month: "Past month" };
export const STATUS_LABELS: Record<StatusFilter, string> = {
  all: "All",
  ongoing: "Ongoing",
  "handed-over": "Handed over",
  ended: "Ended",
};
/** Older saved URLs say `?status=completed`; it means `ended`. */
const STATUS_ALIASES: Record<string, StatusFilter> = { completed: "ended" };
export const GROUP_LABELS: Record<GroupBy, string> = { time: "Time", project: "Project" };

export const DEFAULT_FILTERS: SessionFilters = {
  range: "week",
  months: [],
  projects: [],
  status: "all",
  flaggedOnly: false,
  groupBy: "time",
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
/** How many recent months the month picker offers. */
export const MONTH_CHOICES = 12;

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function parseView(params: URLSearchParams): SessionsView {
  const value = params.get("view");
  return VIEW_ALIASES[value ?? ""] ?? oneOf(value, VIEWS, "all");
}

function parseStatus(value: string | null): StatusFilter {
  const alias = value === null ? undefined : STATUS_ALIASES[value];
  return alias ?? oneOf(value, Object.keys(STATUS_LABELS) as StatusFilter[], DEFAULT_FILTERS.status);
}

/** Reads the filters from the URL; an unknown or missing value falls back to the default. */
export function parseFilters(params: URLSearchParams): SessionFilters {
  const months = (params.get("months") ?? "").split(",").filter((m) => MONTH_PATTERN.test(m));
  return {
    range: oneOf(params.get("range"), Object.keys(RANGE_LABELS) as RangeName[], DEFAULT_FILTERS.range),
    months: [...new Set(months)].sort(),
    projects: params.getAll("project"),
    status: parseStatus(params.get("status")),
    flaggedOnly: params.get("flagged") === "1",
    groupBy: oneOf(params.get("group"), Object.keys(GROUP_LABELS) as GroupBy[], DEFAULT_FILTERS.groupBy),
  };
}

/** A copy of `params` holding `filters`; a value equal to its default is left out so URLs stay short. */
export function writeFilters(params: URLSearchParams, filters: SessionFilters): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of ["range", "months", "project", "status", "flagged", "group"]) next.delete(key);
  if (filters.range !== DEFAULT_FILTERS.range) next.set("range", filters.range);
  if (filters.months.length) next.set("months", filters.months.join(","));
  filters.projects.forEach((project) => next.append("project", project));
  if (filters.status !== DEFAULT_FILTERS.status) next.set("status", filters.status);
  if (filters.flaggedOnly) next.set("flagged", "1");
  if (filters.groupBy !== DEFAULT_FILTERS.groupBy) next.set("group", filters.groupBy);
  return next;
}

export interface FilterApiParams {
  range?: RangeName;
  months?: string[];
  project?: string[];
  status?: StatusFilter;
  flagged_only?: boolean;
}

/** The query parameters of `GET /api/timeline` and `GET /api/transcripts`. The All sessions list has
 *  no time window, so it passes `view: "all"` and gets no `range` or `months`. Chosen months replace the range. */
export function toApiParams(filters: SessionFilters, view: SessionsView): FilterApiParams {
  const params: FilterApiParams = {};
  if (view !== "all") {
    if (filters.months.length) params.months = filters.months;
    else params.range = filters.range;
  }
  if (filters.projects.length) params.project = filters.projects;
  if (filters.status !== "all") params.status = filters.status;
  if (filters.flaggedOnly) params.flagged_only = true;
  return params;
}

export function monthLabel(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
}

/** The bare month name of a `YYYY-MM` value, for a cell under its year's legend. */
export function monthName(month: string): string {
  return MONTH_NAMES[Number(month.slice(5)) - 1];
}

/** The last `count` months, newest first, as `YYYY-MM`. */
export function recentMonths(now: Date, count: number = MONTH_CHOICES): string[] {
  const months: string[] = [];
  for (let back = 0; back < count; back++) {
    const date = new Date(now.getFullYear(), now.getMonth() - back, 1);
    months.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}

const MAX_MONTHS_SHOWN = 3;

function rangeText(filters: SessionFilters): string {
  if (!filters.months.length) return RANGE_LABELS[filters.range];
  if (filters.months.length > MAX_MONTHS_SHOWN) return `${filters.months.length} months`;
  return filters.months.map(monthLabel).join(", ");
}

function projectText(projects: string[]): string {
  if (!projects.length) return "All projects";
  return projects.length === 1 ? projects[0] : `${projects.length} projects`;
}

export interface FilterSummary {
  /** The one line shown beside the Filters button. */
  text: string;
  /** How many filters differ from their default; drives the count badge and the Clear link. */
  count: number;
}

/** The one-line summary and the active count. Status is part of both (the Timeline boards draw "All statuses" and count a chosen status) on every view that has the Status row; the Follow-ups view has its own rows. `extras` are filters only one view has, already
 *  worded (for example "Branch: main"); each counts as one. */
export function summarizeFilters(filters: SessionFilters, view: SessionsView, extras: string[] = []): FilterSummary {
  const parts: string[] = [];
  let count = extras.length;
  if (view !== "all") {
    parts.push(rangeText(filters));
    if (filters.months.length || filters.range !== DEFAULT_FILTERS.range) count += 1;
  }
  parts.push(projectText(filters.projects));
  if (filters.projects.length) count += 1;
  if (view !== "followups") {
    parts.push(filters.status === "all" ? "All statuses" : STATUS_LABELS[filters.status]);
    if (filters.status !== "all") count += 1;
  }
  if (filters.flaggedOnly) {
    parts.push("Flagged only");
    count += 1;
  }
  return { text: [...parts, ...extras].join(" · "), count };
}
