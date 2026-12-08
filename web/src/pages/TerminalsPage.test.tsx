import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { ExternalTerminalRow, PortalTerminalRow, TerminalRow, TerminalTarget } from "../api/types";
import { TerminalsLayout } from "./TerminalsLayout";
import { TerminalsPage } from "./TerminalsPage";

// jsdom has no IndexedDB: an in-memory stand-in for the device key store (nothing paired).
const memory = vi.hoisted(() => {
  let stored: unknown = null;
  return {
    set: (value: unknown) => {
      stored = value;
    },
    storage: {
      load: async () => stored,
      save: async (value: unknown) => {
        stored = value;
      },
      clear: async () => {
        stored = null;
      },
    },
  };
});
vi.mock("../api/deviceStorage", () => ({ indexedDbDeviceStorage: memory.storage }));

const REMOTE_ON = { enabled: true, expires_at: null, state: "ready", step: null, reason: null };
const REMOTE_OFF = { ...REMOTE_ON, enabled: false, state: "off" };
const MOCK_FOLDER = "C:/repos/mock-shop";
const RUNNING_STATE = { state: "running_elsewhere", folder: MOCK_FOLDER, folder_exists: true, running: 1, max_running: 4 };
const ENDED_STATE = { ...RUNNING_STATE, state: "ended" };

interface World {
  isLocal: boolean;
  remote: typeof REMOTE_ON;
  targets: TerminalTarget[];
  sessions: TerminalRow[];
  startError: { status: number; detail: string; extra?: object } | null;
  resumeError: { status: number; detail: string; extra?: object } | null;
  /** The answers of the state route, in order; the last one repeats. */
  states: object[];
  /** When set, a start request waits for it before answering. */
  holdStart: Promise<void> | null;
  calls: { method: string; url: string; body: unknown }[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubServer(world: World) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      world.calls.push({ method, url: input, body });
      if (input === "/api/meta") {
        return json({ refreshed_at: null, is_local: world.isLocal, remote_mode: world.remote });
      }
      if (input === "/api/terminals/targets") return json({ targets: world.targets });
      if (input === "/api/devices") return json({ devices: [{ id: "dev1", name: "Pixel", paired_at: 1, last_seen: 2, sessions: [] }], pending: [] });
      if (input === "/api/terminals" && method === "GET") return json({ sessions: world.sessions });
      if (input === "/api/terminals" && method === "POST") {
        await world.holdStart;
        if (world.startError) {
          return json({ detail: world.startError.detail, ...world.startError.extra }, world.startError.status);
        }
        return json({ ...world.sessions[0], id: "new1" });
      }
      if (input === "/api/terminals/resume" && method === "POST") {
        if (world.resumeError) {
          return json({ detail: world.resumeError.detail, ...world.resumeError.extra }, world.resumeError.status);
        }
        return json({ ...world.sessions[0], id: "resumed1" });
      }
      if (input.startsWith("/api/terminals/sessions/") && input.endsWith("/state")) {
        return json(world.states.length > 1 ? world.states.shift() : world.states[0]);
      }
      if (method === "DELETE") return json({ ...world.sessions[0], status: "exited" });
      return json({ detail: "unexpected" }, 500);
    }),
  );
}

function renderPage(world: World) {
  stubServer(world);
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/terminals"]}>
        <Routes>
          <Route path="/terminals" element={<TerminalsLayout />}>
            <Route index element={<TerminalsPage />} />
            <Route path="devices" element={<div>devices tab</div>} />
          </Route>
          <Route path="/terminals/:id" element={<div>terminal view</div>} />
          <Route path="/" element={<div>home page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const target = (id: string, label: string): TerminalTarget => ({
  id,
  label,
  kind: "project",
  path: `C:\\${label}`,
  project_path: `C:\\${label}`,
  has_live_session: false,
});

const worktree = (id: string, project: string, name: string): TerminalTarget => ({
  id,
  label: `${project} / ${name}`,
  kind: "worktree",
  path: `C:\\${project}\\.trees\\${name}`,
  project_path: `C:\\${project}`,
  has_live_session: false,
});

const running: PortalTerminalRow = {
  origin: "portal",
  session_id: "11111111-1111-1111-1111-111111111111",
  folder_exists: true,
  id: "s1",
  target_id: "t1",
  label: "ledger",
  cwd: "C:\\ledger",
  started_at: "2026-11-23T10:00:00",
  started_by: "dev1",
  viewers: 2,
  status: "running",
  exit_code: null,
  ended_at: null,
  permission_mode: null,
  changes: null,
};
const exited: PortalTerminalRow = {
  ...running,
  id: "s2",
  session_id: "22222222-2222-2222-2222-222222222222",
  label: "notes",
  started_by: "local",
  viewers: 0,
  status: "exited",
  exit_code: 3,
  ended_at: "2026-11-23T10:30:00",
};
const outside: ExternalTerminalRow = {
  id: "33333333-3333-3333-3333-333333333333",
  origin: "terminal",
  session_id: "33333333-3333-3333-3333-333333333333",
  label: "scratch",
  status: "running",
  started_at: "2026-11-23T11:00:00",
  ended_at: null,
  folder_exists: true,
  changes: null,
};
const outsideEnded: ExternalTerminalRow = {
  ...outside,
  id: "44444444-4444-4444-4444-444444444444",
  session_id: "44444444-4444-4444-4444-444444444444",
  label: "old",
  status: "exited",
  ended_at: "2026-11-23T11:20:00",
};

let world: World;
beforeEach(() => {
  memory.set(null);
  world = {
    isLocal: true,
    remote: REMOTE_OFF,
    targets: [target("t1", "ledger"), worktree("w1", "ledger", "login"), target("t2", "notes")],
    sessions: [running, exited],
    startError: null,
    resumeError: null,
    states: [RUNNING_STATE],
    holdStart: null,
    calls: [],
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("TerminalsPage", () => {
  it("lists the sessions with start time, who started them, viewers and state", async () => {
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("ledger");
    expect(first).toHaveTextContent("Started 2026-11-23 10:00:00 by Pixel");
    expect(first).toHaveTextContent("2 viewers");
    expect(first).toHaveTextContent("Running");
    expect(second).toHaveTextContent("by this PC");
    expect(second).toHaveTextContent("0 viewers");
    expect(second).toHaveTextContent("Exited (code 3)");
  });

  it("offers End only on a running session", async () => {
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(within(first).getByRole("button", { name: "End" })).toBeInTheDocument();
    expect(within(second).queryByRole("button", { name: "End" })).not.toBeInTheDocument();
  });

  async function ready() {
    renderPage(world);
    await screen.findByRole("list", { name: "Sessions" });
    await waitFor(() => expect(screen.getByRole("option", { name: "notes" })).toBeInTheDocument());
  }

  function startBody() {
    return world.calls.find((call) => call.method === "POST" && call.url === "/api/terminals")?.body;
  }

  function resumeCall() {
    return world.calls.find((call) => call.method === "POST" && call.url === "/api/terminals/resume");
  }

  it("starts a new session in the first project's folder, then opens it", async () => {
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    expect(startBody()).toEqual({ target_id: "t1", mode: "new" });
  });

  it("keeps Start as the primary button, also while Starting…", async () => {
    let release = () => {};
    world.holdStart = new Promise<void>((resolve) => {
      release = resolve;
    });
    await ready();

    expect(screen.getByRole("button", { name: "Start" })).toHaveClass("button-primary");
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(await screen.findByRole("button", { name: "Starting…" })).toHaveClass("button-primary");
    release();
    await screen.findByText("terminal view");
  });

  it("offers a project's existing worktrees and starts in the chosen one", async () => {
    await ready();

    expect(screen.getByRole("option", { name: "login" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "w1" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    expect(startBody()).toEqual({ target_id: "w1", mode: "new" });
  });

  it("sends mode Continue as continue, and offers no Resume mode", async () => {
    await ready();

    expect(screen.queryByRole("radio", { name: "Resume" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    expect(startBody()).toEqual({ target_id: "t1", mode: "continue" });
  });

  describe("Continue", () => {
    const ELSEWHERE = {
      status: 409,
      detail: "this session runs in a terminal outside the portal: exit it there first",
      extra: { state: "running_elsewhere", session_id: outside.session_id },
    };

    async function startContinue() {
      await ready();
      fireEvent.click(screen.getByRole("radio", { name: "Continue" }));
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
    }

    it("opens the transfer dialog for the session the server names, without the old warning", async () => {
      world.startError = ELSEWHERE;
      await startContinue();

      const dialog = await screen.findByRole("dialog", { name: "Move this session to the Ledger", hidden: true });
      expect(dialog).toHaveTextContent("Running in your terminal");
      expect(screen.queryByRole("dialog", { name: "Continue a running session?", hidden: true })).toBeNull();
      const resume = within(dialog).getByRole("button", { name: "Resume in Ledger", hidden: true });
      expect(resume).toBeDisabled();
      // The reason sits beside the buttons and describes the disabled one; the steps are numbered.
      expect(resume).toHaveAccessibleDescription("Available once the session has ended in your terminal.");
      expect(within(dialog).getByText("1")).toBeInTheDocument();
      expect(within(dialog).getByText("3")).toBeInTheDocument();
      // The folder is the path the server recorded, not the project name.
      expect(await within(dialog).findByText(MOCK_FOLDER)).toBeInTheDocument();
      await waitFor(() =>
        expect(world.calls.some((c) => c.url === `/api/terminals/sessions/${outside.session_id}/state`)).toBe(true),
      );
    });

    it("shows the 404 message when the folder has no previous session", async () => {
      world.startError = { status: 404, detail: "this folder has no previous session to continue: start a new one" };
      await startContinue();

      expect(await screen.findByRole("alert")).toHaveTextContent("no previous session to continue");
    });

    it("shows the server's limit message", async () => {
      const detail = "4 of 4 portal sessions are running. The limit is set in Settings, under Terminals.";
      world.startError = { status: 409, detail };
      await startContinue();

      expect(await screen.findByRole("alert")).toHaveTextContent(detail);
    });
  });

  it("shows the name and type fields only for + new…, and sends them with the project", async () => {
    await ready();
    expect(screen.queryByLabelText("Worktree name")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "C:\\notes" } });
    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "+ new…" } });
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Worktree name"), { target: { value: " login-page " } });
    fireEvent.change(screen.getByLabelText("Worktree type"), { target: { value: "fix" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    expect(startBody()).toEqual({ target_id: "t2", mode: "new", new_worktree: { name: "login-page", type: "fix" } });
  });

  it("hides the name and type fields again when an existing folder is picked", async () => {
    await ready();

    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "+ new…" } });
    expect(screen.getByLabelText("Worktree name")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "t1" } });

    expect(screen.queryByLabelText("Worktree name")).not.toBeInTheDocument();
  });


  it("shows git's or the validator's message when a new worktree is refused", async () => {
    world.startError = { status: 400, detail: "fatal: a branch named 'feat/login' already exists" };
    await ready();

    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "+ new…" } });
    fireEvent.change(screen.getByLabelText("Worktree name"), { target: { value: "login" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't start: fatal: a branch named 'feat/login' already exists",
    );
  });

  it("shows terminal-started rows, with Resume and no Open or End", async () => {
    world.sessions = [outside, outsideEnded];
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("scratch");
    expect(first).toHaveTextContent("in a terminal");
    expect(second).toHaveTextContent("old");
    expect(second).toHaveTextContent("Exited");
    for (const item of [first, second]) {
      expect(within(item).queryByRole("link", { name: "Open" })).not.toBeInTheDocument();
      expect(within(item).queryByRole("button", { name: "End" })).not.toBeInTheDocument();
      expect(within(item).getByRole("button", { name: "Resume" })).toBeEnabled();
    }
  });

  it("offers Open only on a running portal row", async () => {
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(within(first).getByRole("link", { name: "Open" })).toBeInTheDocument();
    expect(within(first).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    expect(within(second).queryByRole("link", { name: "Open" })).not.toBeInTheDocument();
  });

  it("resumes an exited portal row by its session id and opens the new session", async () => {
    world.sessions = [exited];
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    fireEvent.click(within(list).getByRole("button", { name: "Resume" }));

    await screen.findByText("terminal view");
    expect(resumeCall()?.body).toEqual({ session_id: exited.session_id });
  });

  describe("the transfer dialog", () => {
    const TITLE = "Move this session to the Ledger";
    const ELSEWHERE = {
      status: 409,
      detail: "this session runs in a terminal outside the portal: exit it there first",
      extra: { state: "running_elsewhere", session_id: outside.session_id },
    };

    async function openDialog() {
      world.sessions = [outside];
      world.resumeError = ELSEWHERE;
      renderPage(world);
      const list = await screen.findByRole("list", { name: "Sessions" });
      fireEvent.click(within(list).getByRole("button", { name: "Resume" }));
      return screen.findByRole("dialog", { name: TITLE, hidden: true });
    }

    const stateCalls = () => world.calls.filter((c) => c.url.endsWith("/state")).length;

    it("opens, with the steps, when the session runs in the user's terminal", async () => {
      const dialog = await openDialog();

      expect(dialog).toHaveTextContent("scratch");
      expect(dialog).toHaveTextContent("Running in your terminal");
      expect(dialog).toHaveTextContent("/exit");
      expect(dialog).toHaveTextContent("Ctrl+C");
      expect(within(dialog).getByRole("button", { name: "Resume in Ledger", hidden: true })).toBeDisabled();
    });

    it("enables Resume once the polled state turns from running to ended", async () => {
      world.states = [RUNNING_STATE, ENDED_STATE];
      const dialog = await openDialog();

      await waitFor(() => expect(dialog).toHaveTextContent("Session ended in your terminal"), { timeout: 5000 });
      expect(within(dialog).getByRole("button", { name: "Resume in Ledger", hidden: true })).toBeEnabled();
    }, 10_000);

    it("checks again at once when asked", async () => {
      world.states = [RUNNING_STATE, ENDED_STATE];
      const dialog = await openDialog();
      await waitFor(() => expect(stateCalls()).toBe(1));

      fireEvent.click(within(dialog).getByRole("button", { name: "Check again", hidden: true }));

      await waitFor(() => expect(dialog).toHaveTextContent("Session ended in your terminal"));
      expect(stateCalls()).toBe(2);
    });

    it("resumes by the session id and opens the new session", async () => {
      world.states = [ENDED_STATE];
      const dialog = await openDialog();
      await waitFor(() => expect(dialog).toHaveTextContent("Session ended in your terminal"));
      world.resumeError = null;

      fireEvent.click(within(dialog).getByRole("button", { name: "Resume in Ledger", hidden: true }));

      await screen.findByText("terminal view");
      expect(world.calls.filter((c) => c.url === "/api/terminals/resume")).toHaveLength(2);
      expect(resumeCall()?.body).toEqual({ session_id: outside.session_id });
    });

    it("starts nothing and stops polling when cancelled", async () => {
      const dialog = await openDialog();
      await waitFor(() => expect(stateCalls()).toBe(1));

      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel", hidden: true }));
      const polled = stateCalls();
      await new Promise((resolve) => setTimeout(resolve, 2400));

      expect(stateCalls()).toBe(polled);
      expect(world.calls.filter((c) => c.url === "/api/terminals/resume")).toHaveLength(1);
      expect(screen.queryByText("terminal view")).not.toBeInTheDocument();
    });

    it("opens the portal session when the state says it is already there", async () => {
      world.states = [{ state: "in_portal", portal_id: "s9", folder_exists: true, running: 1, max_running: 4 }];
      await openDialog();

      await screen.findByText("terminal view");
    });

    it("says the folder is gone, and keeps Resume disabled", async () => {
      world.states = [{ ...ENDED_STATE, folder_exists: false }];
      const dialog = await openDialog();

      await waitFor(() => expect(dialog).toHaveTextContent("The session's folder no longer exists."));
      expect(within(dialog).getByRole("button", { name: "Resume in Ledger", hidden: true })).toBeDisabled();
    });

    it("says the limit is reached, with links to Terminals and Settings", async () => {
      world.states = [{ ...ENDED_STATE, running: 4, max_running: 4 }];
      const dialog = await openDialog();

      await waitFor(() => expect(dialog).toHaveTextContent("4 of 4 Ledger sessions are running."));
      expect(within(dialog).getByRole("link", { name: "Open Terminals", hidden: true })).toHaveAttribute("href", "/terminals");
      expect(within(dialog).getByRole("link", { name: "Open Settings", hidden: true })).toHaveAttribute("href", "/settings");
      expect(within(dialog).getByRole("button", { name: "Resume in Ledger", hidden: true })).toBeDisabled();
    });
  });

  it("resumes a session that runs nowhere without a dialog", async () => {
    world.sessions = [outsideEnded];
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    fireEvent.click(within(list).getByRole("button", { name: "Resume" }));

    await screen.findByText("terminal view");
    expect(screen.queryByRole("dialog", { name: "Move this session to the Ledger", hidden: true })).toBeNull();
  });

  it("disables Resume with a reason when the folder is gone", async () => {
    world.sessions = [{ ...exited, folder_exists: false }];
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    expect(within(list).getByRole("button", { name: "Resume" })).toBeDisabled();
    expect(list).toHaveTextContent("The session's folder no longer exists.");
  });

  it("shows the server's limit message, with links, when a resume is refused with 409", async () => {
    const detail = "4 of 4 portal sessions are running. The limit is set in Settings, under Terminals.";
    world.sessions = [exited];
    world.resumeError = { status: 409, detail };
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Sessions" });
    fireEvent.click(within(list).getByRole("button", { name: "Resume" }));

    const dialog = await screen.findByRole("dialog", { name: "Session limit reached", hidden: true });
    expect(dialog).toHaveTextContent(detail);
    expect(within(dialog).getByRole("link", { name: "Open Settings", hidden: true })).toBeInTheDocument();
  });

  it("ends a session only after confirmation", async () => {
    renderPage(world);
    const list = await screen.findByRole("list", { name: "Sessions" });

    fireEvent.click(within(list).getByRole("button", { name: "End" }));
    expect(world.calls.some((call) => call.method === "DELETE")).toBe(false);

    const confirm = await screen.findByRole("button", { name: "End session", hidden: true });
    fireEvent.click(confirm);

    await waitFor(() => expect(world.calls).toContainEqual({ method: "DELETE", url: "/api/terminals/s1", body: undefined }));
  });

  it("says so when nothing is running", async () => {
    world.sessions = [];
    renderPage(world);

    expect(await screen.findByText("No sessions to show.")).toBeInTheDocument();
  });

  it("offers pairing to an unpaired device while Remote mode is on, and asks for nothing", async () => {
    world.isLocal = false;
    world.remote = REMOTE_ON;
    renderPage(world);

    expect(await screen.findByRole("link", { name: "Pair it" })).toHaveAttribute("href", "/terminals/devices");
    expect(world.calls.some((call) => call.url === "/api/terminals")).toBe(false);
  });

  it("sends another device home while Remote mode is off", async () => {
    world.isLocal = false;
    renderPage(world);

    expect(await screen.findByText("home page")).toBeInTheDocument();
  });

  it("is available on the PC with Remote mode off", async () => {
    renderPage(world);

    expect(await screen.findByRole("link", { name: "Devices" })).toHaveAttribute("href", "/terminals/devices");
    expect(screen.queryByText("home page")).not.toBeInTheDocument();
  });
});
