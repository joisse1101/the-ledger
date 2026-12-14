import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { Project, ProjectInitStatus, ProjectRepo } from "../../api/types";
import { ProjectDetailPanel } from "./ProjectDetailPanel";
import styles from "./ProjectDetailPanel.module.css";

// The real charts lazy-load vega-embed, which has nothing to draw on in jsdom; what matters here is
// which data each one is handed.
vi.mock("../overview/GroupDonutChart", () => ({
  GroupDonutChart: (props: { groups: { group: string }[]; groupLabel: string }) => (
    <div data-testid="donut">
      {props.groupLabel}:{props.groups.map((g) => g.group).join(",")}
    </div>
  ),
}));
vi.mock("../overview/GroupBarChart", () => ({
  GroupBarChart: (props: { groupLabel: string; headingLevel?: 2 | 3 }) => {
    const Heading = props.headingLevel === 3 ? "h3" : "h2";
    return (
      <div data-testid="bars">
        <Heading>Messages &amp; Cost by Worktree</Heading>
        {props.groupLabel}
      </div>
    );
  },
}));
vi.mock("../overview/ActivityLineChart", () => ({
  ActivityLineChart: (props: { headingLevel?: 2 | 3 }) => {
    const Heading = props.headingLevel === 3 ? "h3" : "h2";
    return (
      <div data-testid="activity">
        <Heading>Activity by Hour of Day</Heading>
      </div>
    );
  },
}));

const project: Project = {
  path: "C:\\repos\\demo",
  name: "demo",
  trust_accepted: true,
  last_session_id: null,
  last_version: "2.0.0",
  last_cost: null,
  last_start_time: null,
  last_duration_ms: null,
  lines_added: null,
  lines_removed: null,
  mcp_servers: [],
};

const summary = {
  projects: 1,
  branches: 1,
  worktrees: 0,
  sessions: 2,
  messages: 4,
  avg_messages_per_session: 2,
  duration: {
    average: { seconds: 30, label: "30s" },
    longest: { seconds: 40, label: "40s", project: "demo", session_id: "s1" },
    shortest: { seconds: 20, label: "20s", project: "demo", session_id: "s2" },
    total: { seconds: 60, label: "1m 0s" },
  },
  cost: {
    average: { amount: 0.5, label: "$0.50" },
    most_expensive: { amount: 1, label: "$1.00", project: "demo", session_id: "s1" },
    cheapest: { amount: 0, label: "$0.00", project: "demo", session_id: "s2" },
    total: { amount: 1, label: "$1.00" },
  },
  tokens: {
    total: 3000,
    average: 1500,
    most: { amount: 2000, project: "demo", session_id: "s1" },
    least: { amount: 1000, project: "demo", session_id: "s2" },
  },
};

const populated = {
  range: "All time",
  empty: false,
  available_ranges: ["All time", "Past week", "Past year"],
  summary,
  groups: [{ group: "main", sessions: 2, messages: 4, cost: 1, share: 100, messages_pct: 100, cost_pct: 100 }],
  group_order: ["main"],
  activity: [],
};

interface ApiOptions {
  isLocal?: boolean;
  overview?: unknown;
  /** The project's repo info; the default is a GitHub repo. */
  repo?: ProjectRepo;
  /** The project's init status; the default is up to date in both commands. */
  initStatus?: ProjectInitStatus;
  /** Answers `DELETE /api/projects`; the default succeeds. */
  deleteResponse?: () => Response | Promise<Response>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const githubRepo: ProjectRepo = {
  path: project.path,
  host: "GitHub",
  url: "https://github.com/acme/demo",
  issues: 7,
  prs: 2,
};

const upToDate: ProjectInitStatus = {
  path: project.path,
  opsx: { status: "up-to-date", blocks: [{ file: "openspec/config.yaml", section: null, state: "current" }] },
  docs: { status: "up-to-date", blocks: [{ file: "CLAUDE.md", section: "Project", state: "current" }] },
};

function stubApi({
  isLocal = true,
  overview = populated,
  repo = githubRepo,
  initStatus = upToDate,
  deleteResponse,
}: ApiOptions = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/meta")) return json({ refreshed_at: null, is_local: isLocal, remote_mode: { enabled: false, expires_at: null, state: "off", step: null, reason: null } });
      if (url.startsWith("/api/overview")) return json(overview);
      if (url.startsWith("/api/projects/repos")) return json({ repos: [repo] });
      if (url.startsWith("/api/projects/init-status")) return json({ statuses: [initStatus] });
      if (url.startsWith("/api/projects") && init?.method === "DELETE") {
        return deleteResponse ? deleteResponse() : json({ deleted: project.path });
      }
      return json({ projects: [project] });
    }),
  );
}

function renderPanel(onDeleted = vi.fn()) {
  const client = createQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <ProjectDetailPanel project={project} onDeleted={onDeleted} />
    </QueryClientProvider>,
  );
  const dialog = view.container.querySelector("dialog") as HTMLDialogElement;
  return { ...view, client, dialog, onDeleted };
}

const calls = (prefix: string) =>
  vi.mocked(fetch).mock.calls.filter(([url]) => (url as string).startsWith(prefix));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ProjectDetailPanel charts", () => {
  it("renders the three charts, grouped by worktree or branch, for that project", async () => {
    stubApi();
    const { client } = renderPanel();

    expect(await screen.findByTestId("donut")).toHaveTextContent("worktree:main");
    expect(screen.getByTestId("bars")).toHaveTextContent("worktree");
    expect(screen.getByTestId("activity")).toBeInTheDocument();

    const url = calls("/api/overview")[0][0] as string;
    const params = new URL(url, "http://x").searchParams;
    expect(params.get("project")).toBe(project.path);
    expect(params.get("group_by")).toBe("worktree");
    expect(params.get("bucket_minutes")).toBe("60");
    expect(params.get("range")).toBe("All time");
    client.clear();
  });

  it("shows the branch and worktree counts side by side", async () => {
    stubApi({ overview: { ...populated, summary: { ...summary, branches: 3, worktrees: 2 } } });
    const { client } = renderPanel();
    await screen.findByTestId("donut");

    expect(screen.getByText("Branches").nextElementSibling).toHaveTextContent("3");
    expect(screen.getByText("Worktrees").nextElementSibling).toHaveTextContent("2");
    client.clear();
  });

  it("nests the chart titles as level-3 headings under the level-2 panel title", async () => {
    stubApi();
    const { client } = renderPanel();
    await screen.findByTestId("donut");

    expect(screen.getByRole("heading", { level: 2, name: project.name })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: /Messages & Cost by Worktree/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: /Activity by Hour of Day/ })).toBeInTheDocument();
    client.clear();
  });

  it("explains the asterisk beside the stats when an extreme session's cost is estimated", async () => {
    const estimated = { cost_source: "estimated", unpriced_models: [], cost_state_flagged: false };
    const estimatedSummary = {
      ...summary,
      cost: { ...summary.cost, most_expensive: { ...summary.cost.most_expensive, ...estimated } },
    };
    stubApi({ overview: { ...populated, summary: estimatedSummary } });
    const { client } = renderPanel();
    await screen.findByTestId("donut");

    expect(screen.getByText(/An estimated cost: this app's own sum of the session's priced messages/)).toBeInTheDocument();
    client.clear();
  });

  it("shows no estimate note when no extreme session's cost is estimated", async () => {
    stubApi();
    const { client } = renderPanel();
    await screen.findByTestId("donut");

    expect(screen.queryByText(/An estimated cost:/)).not.toBeInTheDocument();
    client.clear();
  });

  it("re-queries the same project when the range changes", async () => {
    stubApi();
    const { client } = renderPanel();
    await screen.findByTestId("donut");

    fireEvent.click(screen.getByRole("radio", { name: "Past week" }));

    await waitFor(() => {
      const last = calls("/api/overview").at(-1)![0] as string;
      const params = new URL(last, "http://x").searchParams;
      expect(params.get("range")).toBe("Past week");
      expect(params.get("project")).toBe(project.path);
    });
    client.clear();
  });

  it("says so, instead of drawing empty charts, when the range has no sessions", async () => {
    stubApi({ overview: { range: "All time", empty: true, available_ranges: [] } });
    const { client } = renderPanel();

    expect(await screen.findByText("No sessions found for this project.")).toBeInTheDocument();
    expect(screen.queryByTestId("donut")).not.toBeInTheDocument();
    client.clear();
  });

  it("disables the time ranges that have no sessions for the project", async () => {
    stubApi({ overview: populated });
    const { client } = renderPanel();
    await screen.findByTestId("donut");

    expect(screen.getByRole("radio", { name: "All time" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Past week" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Today" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Past month" })).toBeDisabled();
    client.clear();
  });

  it("names the range in the empty message for any other range", async () => {
    stubApi({ overview: { range: "Today", empty: true, available_ranges: ["All time", "Today"] } });
    const { client } = renderPanel();
    await screen.findByText("No sessions found for this project.");

    fireEvent.click(screen.getByRole("radio", { name: "Today" }));

    expect(await screen.findByText("No sessions found for today.")).toBeInTheDocument();
    client.clear();
  });
});

describe("ProjectDetailPanel delete", () => {
  it("offers no delete control from another device", async () => {
    stubApi({ isLocal: false });
    const { client } = renderPanel();
    await screen.findByTestId("donut");
    await waitFor(() => expect(calls("/api/meta").length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
    client.clear();
  });

  it("opens a confirmation naming the path, without deleting yet", async () => {
    stubApi();
    const { client, dialog } = renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Delete project" }));

    expect(dialog.open).toBe(true);
    expect(dialog).toHaveTextContent(project.path);
    expect(dialog).toHaveTextContent("This cannot be undone.");
    expect(calls("/api/projects").filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
    client.clear();
  });

  it("titles the confirmation with the project name and lists Cancel before Delete project", async () => {
    stubApi();
    const { client, dialog } = renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Delete project" }));

    expect(within(dialog).getByRole("heading", { name: "Delete demo?" })).toBeInTheDocument();
    const labels = Array.from(dialog.querySelectorAll("button")).map((button) => button.textContent);
    expect(labels).toEqual(["Cancel", "Delete project"]);
    client.clear();
  });

  it("closes without deleting when cancelled", async () => {
    stubApi();
    const { client, dialog, onDeleted } = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Delete project" }));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(dialog.open).toBe(false);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(calls("/api/projects").filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
    client.clear();
  });

  it("deletes that project's path, then closes the modal and reports it", async () => {
    stubApi();
    const { client, dialog, onDeleted } = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Delete project" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete project" }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    const [url, init] = calls("/api/projects").find(([, i]) => i?.method === "DELETE")!;
    expect(new URL(url as string, "http://x").searchParams.get("path")).toBe(project.path);
    expect(init?.method).toBe("DELETE");
    expect(dialog.open).toBe(false);
    client.clear();
  });

  it("keeps the modal open and shows the server's error when the delete fails", async () => {
    stubApi({ deleteResponse: () => json({ detail: "Deleting a project needs a local request." }, 403) });
    const { client, dialog, onDeleted } = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Delete project" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete project" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Deleting a project needs a local request.");
    expect(dialog.open).toBe(true);
    expect(onDeleted).not.toHaveBeenCalled();

    // The failed action is offered again as Retry, which sends a second DELETE.
    fireEvent.click(await within(dialog).findByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(calls("/api/projects").filter(([, init]) => init?.method === "DELETE")).toHaveLength(2),
    );
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    // Cancelling clears the stale error, so the next attempt doesn't open on it.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    client.clear();
  });

  it("disables the modal's controls while the delete is in flight", async () => {
    let finish: (response: Response) => void = () => {};
    stubApi({ deleteResponse: () => new Promise<Response>((resolve) => (finish = resolve)) });
    const { client, dialog } = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Delete project" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete project" }));

    const busy = await screen.findByRole("button", { name: "Deleting…" });
    expect(busy).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(dialog.open).toBe(true);

    finish(json({ deleted: project.path }));
    await waitFor(() => expect(dialog.open).toBe(false));
    client.clear();
  });
});

describe("ProjectDetailPanel init status", () => {
  const outdatedDocs: ProjectInitStatus = {
    path: project.path,
    opsx: { status: "up-to-date", blocks: [{ file: "openspec/config.yaml", section: null, state: "current" }] },
    docs: {
      status: "outdated",
      blocks: [
        { file: "CLAUDE.md", section: "Commands", state: "stale" },
        { file: "wiki/Home.md", section: null, state: "missing" },
        { file: "CLAUDE.md", section: "Project", state: "current" },
      ],
    },
  };

  it("lists an outdated docs setup's stale and missing blocks under Docs only", async () => {
    stubApi({ initStatus: outdatedDocs });
    const { client } = renderPanel();

    const section = await screen.findByRole("region", { name: "Init status" });

    expect(within(section).getByRole("heading", { name: "Docs" })).toBeInTheDocument();
    expect(within(section).queryByRole("heading", { name: "OpenSpec" })).not.toBeInTheDocument();
    const lines = within(section).getAllByRole("listitem").map((item) => item.textContent);
    expect(lines).toEqual(["CLAUDE.md (Commands): stale", "wiki/Home.md: missing"]);
    client.clear();
  });

  it("shows no section for an up-to-date project", async () => {
    stubApi();
    const { client } = renderPanel();
    await screen.findByTestId("donut");
    await waitFor(() => expect(calls("/api/projects/init-status").length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.queryByRole("region", { name: "Init status" })).not.toBeInTheDocument();
    client.clear();
  });

  it("is shown on another device too", async () => {
    stubApi({ isLocal: false, initStatus: outdatedDocs });
    const { client } = renderPanel();

    expect(await screen.findByRole("region", { name: "Init status" })).toBeInTheDocument();
    await waitFor(() => expect(calls("/api/meta").length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Delete project" })).not.toBeInTheDocument();
    client.clear();
  });
});

describe("ProjectDetailPanel Open project", () => {
  it("links to the repo's web page in a new tab", async () => {
    stubApi();
    const { client } = renderPanel();

    const link = await screen.findByRole("link", { name: "Open project" });

    expect(link).toHaveAttribute("href", "https://github.com/acme/demo");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    client.clear();
  });

  it("comes before Delete project, which carries the separating class", async () => {
    stubApi({ isLocal: true });
    const { client } = renderPanel();

    const open = await screen.findByRole("link", { name: "Open project" });
    const del = await screen.findByRole("button", { name: "Delete project" });

    expect(open.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(styles.danger).toBeTruthy();
    expect(del).toHaveClass(styles.danger);
    client.clear();
  });

  it("is shown on another device too, which has no Delete project", async () => {
    stubApi({ isLocal: false });
    const { client } = renderPanel();

    expect(await screen.findByRole("link", { name: "Open project" })).toBeInTheDocument();
    await waitFor(() => expect(calls("/api/meta").length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Delete project" })).not.toBeInTheDocument();
    client.clear();
  });

  it("is not shown for a project without a remote", async () => {
    stubApi({ repo: { path: project.path, host: null, url: null, issues: null, prs: null } });
    const { client } = renderPanel();
    await screen.findByTestId("donut");
    await waitFor(() => expect(calls("/api/projects/repos").length).toBeGreaterThan(0));

    expect(screen.queryByRole("link", { name: "Open project" })).not.toBeInTheDocument();
    client.clear();
  });
});
