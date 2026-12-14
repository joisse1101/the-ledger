import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useProjectInitStatus, useProjectRepos, useProjects } from "../../api/queries";
import type { InitCheck, Project, ProjectInitStatus, ProjectRepo } from "../../api/types";
import { formatCost, formatCount, formatDateTime, formatText } from "../../lib/format";
import { ResponsiveList } from "../list/ResponsiveList";
import type { ListColumn } from "../list/types";

function linesChanged(project: Project): string {
  if (project.lines_added == null && project.lines_removed == null) return "--";
  return `+${formatCount(project.lines_added ?? 0)}/-${formatCount(project.lines_removed ?? 0)}`;
}

type RepoByPath = ReadonlyMap<string, ProjectRepo>;

/** Issue and PR counts, or `--` while they load and whenever they can't be known. */
function repoCount(count: number | null | undefined): string {
  return count == null ? "--" : formatCount(count);
}

function sourceLabel(repo: ProjectRepo | undefined): string {
  return repo?.host ?? "--";
}

/** The host name as a link to the repo's page. Clicking it must not also toggle the row. */
function sourceLink(repo: ProjectRepo | undefined): ReactNode {
  if (!repo?.url || !repo.host) return "--";
  return (
    <a href={repo.url} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>
      {repo.host}
    </a>
  );
}

type InitByPath = ReadonlyMap<string, ProjectInitStatus>;
type InitCommand = "opsx" | "docs";

const INIT_STATUS_LABELS: Record<InitCheck["status"], Record<InitCommand, string>> = {
  "up-to-date": { opsx: "Up to date", docs: "Up to date" },
  outdated: { opsx: "Outdated", docs: "Outdated" },
  "not-set-up": { opsx: "Not set up", docs: "Not set up" },
  "not-applicable": { opsx: "No OpenSpec", docs: "No wiki" },
  unknown: { opsx: "Unknown", docs: "Unknown" },
};

/** One command's status as text, or `--` while the query loads or failed, or for a project it lacks. */
function initLabel(status: ProjectInitStatus | undefined, command: InitCommand): string {
  return status ? INIT_STATUS_LABELS[status[command].status][command] : "--";
}

function buildColumns(repoByPath: RepoByPath, initByPath: InitByPath): ListColumn<Project>[] {
  return [
    { key: "name", header: "Name", priority: "high", weight: 1.3, render: (p) => formatText(p.name) },
    { key: "path", header: "Path", priority: "high", weight: 2.2, cardPriority: "secondary", render: (p) => <code>{p.path}</code> },
    {
      key: "source",
      header: "Source",
      priority: "low",
      weight: 0.9,
      render: (p) => sourceLink(repoByPath.get(p.path)),
      // A card is one button, so the link is plain text there; the panel's "Open project" is the link.
      renderCard: (p) => sourceLabel(repoByPath.get(p.path)),
    },
    {
      key: "issues",
      header: "Issues",
      priority: "low",
      weight: 0.65,
      align: "end",
      render: (p) => repoCount(repoByPath.get(p.path)?.issues),
    },
    {
      key: "prs",
      header: "PRs",
      priority: "low",
      weight: 0.55,
      align: "end",
      render: (p) => repoCount(repoByPath.get(p.path)?.prs),
    },
    {
      key: "opsx",
      header: "OpenSpec",
      priority: "low",
      // Wide enough for "No OpenSpec", its longest label.
      weight: 1.1,
      render: (p) => initLabel(initByPath.get(p.path), "opsx"),
    },
    {
      key: "docs",
      header: "Docs",
      priority: "low",
      weight: 0.9,
      render: (p) => initLabel(initByPath.get(p.path), "docs"),
    },
    ...otherColumns,
  ];
}

const otherColumns: ListColumn<Project>[] = [
  {
    key: "trust_accepted",
    header: "Trusted",
    priority: "low",
    weight: 0.9,
    cardPriority: "secondary",
    render: (p) => (p.trust_accepted ? "Trusted" : "Not trusted"),
  },
  {
    key: "last_session_id",
    header: "Last Session",
    priority: "low",
    weight: 1.1,
    cardPriority: "hidden",
    render: (p) => (p.last_session_id ? <code>{p.last_session_id}</code> : "--"),
  },
  { key: "last_version", header: "Version", priority: "low", weight: 0.8, cardPriority: "secondary", render: (p) => formatText(p.last_version) },
  {
    key: "last_cost",
    header: "Last Cost",
    priority: "high",
    weight: 1.0,
    align: "end",
    cardPriority: "secondary",
    render: (p) => formatCost(p.last_cost),
  },
  {
    key: "last_start_time",
    header: "Last Started",
    priority: "high",
    weight: 1.25,
    cardPriority: "secondary",
    render: (p) => formatDateTime(p.last_start_time),
  },
  {
    key: "lines",
    header: "Lines +/-",
    priority: "low",
    weight: 0.9,
    align: "end",
    cardPriority: "secondary",
    render: linesChanged,
  },
  {
    key: "mcp_servers",
    header: "MCP Servers",
    priority: "low",
    weight: 1.3,
    cardPriority: "hidden",
    render: (p) => (p.mcp_servers.length ? p.mcp_servers.join(", ") : "--"),
  },
];

export interface ProjectsListProps {
  /** Paths of the projects currently expanded; any number can be open at once, each accented and
   *  showing `renderExpanded`'s content inline beneath its row. */
  expandedPaths: Set<string>;
  /** Clicking a row toggles whether that project's panel is open. */
  onToggle: (project: Project) => void;
  /** The panel rendered inline beneath an expanded project's row. */
  renderExpanded: (project: Project) => ReactNode;
}

/** The Projects page's list: every project Claude Code has been run or trusted in. Clicking a row
 *  opens or closes that project's detail panel directly beneath it - it never deletes anything,
 *  and it works on every device. */
export function ProjectsList({ expandedPaths, onToggle, renderExpanded }: ProjectsListProps) {
  const projects = useProjects();
  const rows = projects.data?.projects ?? [];
  const repos = useProjectRepos().data?.repos;
  const statuses = useProjectInitStatus().data?.statuses;
  const columns = useMemo(
    () =>
      buildColumns(
        new Map((repos ?? []).map((repo) => [repo.path, repo])),
        new Map((statuses ?? []).map((status) => [status.path, status])),
      ),
    [repos, statuses],
  );
  const sectionRef = useRef<HTMLElement>(null);
  // The path a click just opened, so the effect below knows which row to scroll to once its panel
  // has actually rendered - closing a row, or a re-render for any other reason, scrolls nothing.
  const pendingScrollPath = useRef<string | null>(null);

  const handleSelect = (project: Project) => {
    if (!expandedPaths.has(project.path)) pendingScrollPath.current = project.path;
    onToggle(project);
  };

  useEffect(() => {
    const path = pendingScrollPath.current;
    if (path === null || !expandedPaths.has(path)) return;
    pendingScrollPath.current = null;
    const row = Array.from(sectionRef.current?.querySelectorAll<HTMLElement>("[data-row-id]") ?? []).find(
      (el) => el.dataset.rowId === path,
    );
    if (!row) return;

    const scrollRowIntoView = () => row.scrollIntoView?.({ block: "start", behavior: "smooth" });
    scrollRowIntoView();

    // The row's own position doesn't move once its panel (the very next sibling) starts rendering
    // beneath it, but the panel's content (the overview query, then its charts) can still be
    // loading at that first scroll - the page isn't tall enough yet for the browser to bring the
    // row all the way to the top. Keep re-scrolling as the panel grows until it settles.
    const panel = row.nextElementSibling;
    if (!panel) return;
    const observer = new ResizeObserver(scrollRowIntoView);
    observer.observe(panel);
    const stopWatching = window.setTimeout(() => observer.disconnect(), 2000);
    return () => {
      observer.disconnect();
      window.clearTimeout(stopWatching);
    };
  }, [expandedPaths]);

  return (
    <section aria-label="Projects" ref={sectionRef}>
      <ResponsiveList
        columns={columns}
        rows={rows}
        rowId={(p) => p.path}
        onSelect={handleSelect}
        rowLabel={(p) => `${expandedPaths.has(p.path) ? "Hide" : "Show"} details for ${p.name}`}
        emptyMessage="No Claude projects found."
        ariaLabel="Projects"
        rowClassName={(p) => (expandedPaths.has(p.path) ? "row-selected" : undefined)}
        expandedIds={expandedPaths}
        renderExpanded={renderExpanded}
      />
    </section>
  );
}
