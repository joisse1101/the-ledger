import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { ExternalTerminalRow, LiveSession, PortalTerminalRow, TerminalRow, TerminalTarget } from "../api/types";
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
  /** The Live list the phone cards join to the sessions. */
  live: LiveSession[];
  /** The window is phone-sized (the default): the list is cards and the start form is a sheet. A wide
   *  window shows the shell's rail, which the session-limit tests read. */
  narrow: boolean;
  startError: { status: number; detail: string; extra?: object } | null;
  resumeError: { status: number; detail: string; extra?: object } | null;
  /** The answers of the state route, in order; the last one repeats. */
  states: object[];
  /** When set, a start request waits for it before answering. */
  holdStart: Promise<void> | null;
  calls: { method: string; url: string; body: unknown }[];
  /** The counts the list answers with; ending a session lowers `running`. */
  running: number;
  maxRunning: number;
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
      if (input === "/api/live") return json({ sessions: world.live });
      if (input === "/api/terminals/targets") return json({ targets: world.targets });
      if (input === "/api/devices") return json({ devices: [{ id: "dev1", name: "Pixel", paired_at: 1, last_seen: 2, sessions: [] }], pending: [] });
      if (input === "/api/terminals" && method === "GET") return json({ sessions: world.sessions, running: world.running, max_running: world.maxRunning });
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
      if (method === "DELETE") {
        world.running -= 1;
        return json({ ...world.sessions[0], status: "exited" });
      }
      return json({ detail: "unexpected" }, 500);
    }),
  );
}

function renderPage(world: World, path = "/terminals") {
  stubServer(world);
  // jsdom has no matchMedia: every width query matches on a wide window, none on a phone.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: !world.narrow,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/terminals" element={<TerminalsLayout />}>
            <Route index element={<TerminalsPage />} />
            <Route path="devices" element={<div>devices tab</div>} />
            <Route path=":id" element={<div>terminal view</div>} />
          </Route>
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
  ended_by: null,
  crash_tool: null,
  permission_mode: null,
  model: null,
  task_count: 0,
  worktree: null,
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
  model: null,
  task_count: 0,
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
    live: [],
    narrow: true,
    startError: null,
    resumeError: null,
    states: [RUNNING_STATE],
    holdStart: null,
    calls: [],
    running: 1,
    maxRunning: 4,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("TerminalsPage", () => {
  function resumeCall() {
    return world.calls.find((call) => call.method === "POST" && call.url === "/api/terminals/resume");
  }

  // The start form is the "New session" sheet on a phone.
  describe("start form, phone", () => {
  async function ready() {
    renderPage(world);
    await screen.findByLabelText("Sessions");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    await waitFor(() => expect(screen.getByRole("option", { name: "notes" })).toBeInTheDocument());
  }

  function startBody() {
    return world.calls.find((call) => call.method === "POST" && call.url === "/api/terminals")?.body;
  }

  it("starts a new session in the first project's folder, then opens it", async () => {
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    expect(startBody()).toEqual({ target_id: "t1", mode: "new", permission_mode: "default" });
  });

  it("closes the sheet and shows a Starting… row with Cancel after Start", async () => {
    let release = () => {};
    world.holdStart = new Promise<void>((resolve) => {
      release = resolve;
    });
    await ready();

    expect(screen.getByRole("button", { name: "Start" })).toHaveClass("button-primary");
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    const row = await screen.findByRole("status");
    expect(row).toHaveTextContent("Starting…");
    expect(within(row).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
    release();
    await screen.findByText("terminal view");
  });

  it("offers a project's existing worktrees and starts in the chosen one", async () => {
    await ready();

    expect(screen.getByRole("option", { name: "login" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "w1" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    expect(startBody()).toEqual({ target_id: "w1", mode: "new", permission_mode: "default" });
  });

  it("has Project, Worktree and Ask before, defaulting to Ask each time and Project folder", async () => {
    await ready();

    expect(screen.getByLabelText("Project")).toBeInTheDocument();
    expect(screen.getByLabelText("Worktree")).toHaveDisplayValue("Project folder");
    const askBefore = screen.getByRole("radiogroup", { name: "Ask before" });
    await within(askBefore).findByRole("radio", { name: "Auto-approve" });
    const names = within(askBefore).getAllByRole("radio").map((radio) => radio.textContent);
    expect(names).toEqual(["Ask each time", "Accept edits", "Plan only", "Auto-approve"]);
    expect(within(askBefore).getByRole("radio", { name: "Ask each time" })).toHaveAttribute("aria-checked", "true");
  });

  it("has no New or Continue selector", async () => {
    await ready();

    expect(screen.queryByRole("radio", { name: "New" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Continue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("sends the chosen mode for an existing worktree", async () => {
    await ready();

    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "w1" } });
    fireEvent.click(screen.getByRole("radio", { name: "Plan only" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    expect(startBody()).toEqual({ target_id: "w1", mode: "new", permission_mode: "plan" });
  });

  it("shows the server's limit message", async () => {
    const detail = "4 of 4 portal sessions are running. The limit is set in Settings, under Terminals.";
    world.startError = { status: 409, detail };
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(detail);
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
    expect(startBody()).toEqual({
      target_id: "t2",
      mode: "new",
      permission_mode: "default",
      new_worktree: { name: "login-page", type: "fix" },
    });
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

    const message = "fatal: a branch named 'feat/login' already exists";
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
  });

  it("shows terminal-started rows with Resume and no link", async () => {
    world.sessions = [outside, outsideEnded];
    renderPage(world);

    const list = await screen.findByRole("group", { name: "Sessions" });
    for (const name of ["scratch", "old"]) {
      const item = within(list).getByText(name).closest("li") as HTMLElement;
      expect(within(item).queryByRole("link")).not.toBeInTheDocument();
      expect(within(item).getByRole("button", { name: "Resume" })).toBeEnabled();
    }
  });

  it("opens a running portal card, which has no Resume", async () => {
    renderPage(world);

    const list = await screen.findByRole("group", { name: "Sessions" });
    const item = within(list).getByText("ledger").closest("li") as HTMLElement;
    expect(within(item).getByRole("link")).toHaveAttribute("href", "/terminals/s1");
    expect(within(item).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("opens an ended portal card read-only, with its Resume button beside the link", async () => {
    renderPage(world);

    const list = await screen.findByRole("group", { name: "Sessions" });
    const item = within(list).getByText("notes").closest("li") as HTMLElement;
    const link = within(item).getByRole("link");
    expect(link).toHaveAttribute("href", "/terminals/s2");
    const resume = within(item).getByRole("button", { name: "Resume" });
    expect(link).not.toContainElement(resume);
  });

  it("resumes an exited portal row by its session id and opens the new session", async () => {
    world.sessions = [exited];
    renderPage(world);

    const list = await screen.findByRole("group", { name: "Sessions" });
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
      const list = await screen.findByRole("group", { name: "Sessions" });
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

    const list = await screen.findByRole("group", { name: "Sessions" });
    fireEvent.click(within(list).getByRole("button", { name: "Resume" }));

    await screen.findByText("terminal view");
    expect(screen.queryByRole("dialog", { name: "Move this session to the Ledger", hidden: true })).toBeNull();
  });

  it("disables Resume with a reason when the folder is gone", async () => {
    world.sessions = [{ ...exited, folder_exists: false }];
    renderPage(world);

    const list = await screen.findByRole("group", { name: "Sessions" });
    expect(within(list).getByRole("button", { name: "Resume" })).toBeDisabled();
    expect(list).toHaveTextContent("The session's folder no longer exists.");
  });

  it("shows the server's limit message, with links, when a resume is refused with 409", async () => {
    const detail = "4 of 4 portal sessions are running. The limit is set in Settings, under Terminals.";
    world.sessions = [exited];
    world.resumeError = { status: 409, detail };
    renderPage(world);

    const list = await screen.findByRole("group", { name: "Sessions" });
    fireEvent.click(within(list).getByRole("button", { name: "Resume" }));

    const dialog = await screen.findByRole("dialog", { name: "Session limit reached", hidden: true });
    expect(dialog).toHaveTextContent(detail);
    expect(within(dialog).getByRole("link", { name: "Open Settings", hidden: true })).toBeInTheDocument();
  });

  it("shows the No terminals yet block, with a New session button, when nothing is running", async () => {
    world.sessions = [];
    renderPage(world);

    expect(await screen.findByRole("heading", { name: "No terminals yet" })).toBeInTheDocument();
    expect(
      screen.getByText("Claude sessions you start here run on this PC. They keep going when you close this page."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No sessions to show.")).toBeNull();
    const block = within(screen.getByRole("region", { name: "No terminals yet" }));
    fireEvent.click(block.getByRole("button", { name: "New session" }));
    expect(await screen.findByRole("dialog", { name: "New session" })).toBeInTheDocument();
  });

  it("offers pairing to an unpaired device while Remote mode is on, and asks for nothing", async () => {
    world.isLocal = false;
    world.remote = REMOTE_ON;
    renderPage(world);

    expect(await screen.findByText("This device isn't paired yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pair this device" })).toHaveAttribute("href", "/terminals/devices");
    expect(world.calls.some((call) => call.url === "/api/terminals")).toBe(false);
  });

  it("shows the unpaired screen in place of an open session too", async () => {
    world.isLocal = false;
    world.remote = REMOTE_ON;
    renderPage(world, "/terminals/s1");

    expect(await screen.findByText("This device isn't paired yet")).toBeInTheDocument();
    expect(screen.queryByText("terminal view")).not.toBeInTheDocument();
  });

  it("keeps the Devices page reachable for an unpaired device, so it can pair", async () => {
    world.isLocal = false;
    world.remote = REMOTE_ON;
    renderPage(world, "/terminals/devices");

    expect(await screen.findByText("devices tab")).toBeInTheDocument();
    expect(screen.queryByText("This device isn't paired yet")).not.toBeInTheDocument();
  });

  it("shows the Remote-off screen to another device instead of redirecting", async () => {
    world.isLocal = false;
    renderPage(world);

    expect(await screen.findByText("Remote access is off")).toBeInTheDocument();
    expect(screen.queryByText("home page")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Live" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Turn on in Settings" })).toHaveAttribute("href", "/settings");
    expect(world.calls.some((call) => call.url === "/api/terminals")).toBe(false);
  });

  it("is available on the PC with Remote mode off", async () => {
    world.narrow = false;
    renderPage(world);

    // On a wide window the shell's rail ends with the Devices link, in place of the phone's tab.
    expect(await screen.findByRole("link", { name: "Paired devices" })).toHaveAttribute("href", "/terminals/devices");
    expect(screen.queryByText("home page")).not.toBeInTheDocument();
    expect(screen.queryByText("Remote access is off")).not.toBeInTheDocument();
  });

  describe("session limit", () => {
    const LIMIT = "You have reached the limit of running sessions. End one to start another.";
    const rail = async () => within(await screen.findByRole("complementary", { name: "Terminals" }));

    beforeEach(() => {
      world.narrow = false;
    });

    it("shows N of M and keeps New session enabled below the limit", async () => {
      renderPage(world);

      const scope = await rail();
      expect(await scope.findByText("1 of 4 sessions running on this PC")).toBeInTheDocument();
      expect(scope.getByRole("button", { name: "New session" })).toBeEnabled();
    });

    it("shows the sentence, a Settings link and a disabled New session at the limit on the PC", async () => {
      world.running = 4;
      renderPage(world);

      const scope = await rail();
      expect(await scope.findByRole("link", { name: "Change the limit in Settings" })).toHaveAttribute(
        "href",
        "/settings#terminals",
      );
      expect(document.getElementById("terminals-limit-note")).toHaveTextContent(LIMIT);
      expect(scope.getByRole("button", { name: "New session" })).toBeDisabled();
    });

    it("disables Resume with the limit sentence and sends no request when it is clicked", async () => {
      world.running = 4;
      world.sessions = [exited];
      renderPage(world);

      const list = await screen.findByRole("group", { name: "Sessions" });
      const resume = within(list).getByRole("button", { name: "Resume" });
      await waitFor(() => expect(resume).toBeDisabled());
      expect(resume).toHaveAttribute("title", LIMIT);
      fireEvent.click(resume);

      expect(resumeCall()).toBeUndefined();
    });

    it("keeps the folder-gone reason when the limit applies too", async () => {
      world.running = 4;
      world.sessions = [{ ...exited, folder_exists: false }];
      renderPage(world);

      const list = await screen.findByRole("group", { name: "Sessions" });
      const resume = within(list).getByRole("button", { name: "Resume" });
      await waitFor(() => expect(document.getElementById("terminals-limit-note")).not.toBeNull());
      expect(resume).toBeDisabled();
      expect(resume).toHaveAttribute("title", "The session's folder no longer exists.");
    });

    it("disables the phone toolbar's New session and a card's Resume at the limit", async () => {
      world.narrow = true;
      world.running = 4;
      world.sessions = [exited];
      renderPage(world);

      const resume = await screen.findByRole("button", { name: "Resume" });
      await waitFor(() => expect(screen.getByRole("button", { name: "New session" })).toBeDisabled());
      expect(screen.getByRole("button", { name: "New session" })).toHaveAttribute("title", LIMIT);
      expect(resume).toBeDisabled();
      expect(resume).toHaveAttribute("title", LIMIT);
    });
  });

  describe("the rail", () => {
    it("shows the model and task tags and a Crashed row with Resume", async () => {
      world.narrow = false;
      world.sessions = [
        { ...running, id: "p1", label: "acme-billing", session_id: "s-need", model: "claude-opus-4-5", task_count: 2 },
        { ...exited, id: "p4", label: "weather-cli", session_id: "s-end", ended_by: "crash", exit_code: 1, task_count: 2 },
      ];
      renderPage(world);

      const scope = within(await screen.findByRole("complementary", { name: "Terminals" }));
      const acme = (await scope.findByText("acme-billing")).closest("a") as HTMLElement;
      expect(within(acme).getByRole("img", { name: "Model Opus 4.5" })).toBeInTheDocument();
      expect(within(acme).getByRole("img", { name: "2 background tasks" })).toHaveTextContent("2 tasks");
      const crashed = scope.getByText("weather-cli").closest("a") as HTMLElement;
      expect(crashed).toHaveTextContent("Crashed");
      expect(crashed.querySelector("[data-shape='triangle']")).not.toBeNull();
      expect(within(crashed).queryByRole("img", { name: /background task/ })).toBeNull();
      expect(scope.getByRole("button", { name: "Resume" })).toBeEnabled();
    });
  });

  describe("on a phone", () => {
    const liveItem = (sessionId: string, overrides: Partial<LiveSession>): LiveSession => ({
      session_id: sessionId,
      pid: 1,
      name: "",
      project: "mock",
      title: "",
      status: "your-turn", status_label: "Your turn", status_raw: "idle", waiting_for: "", quiet_minutes: null,
      kind: "interactive",
      started_at: null,
      updated_at: "2026-11-23T10:00:00",
      last_message: "",
      first_prompt: "",
      git_branch: "",
      context: null,
      compact: null,
      pending_decision: null,
      auto_approve: false,
      auto_approve_by: null,
      last_auto_approved: null,
      ...overrides,
    });

    beforeEach(() => {
      world.narrow = true;
      world.sessions = [
        { ...running, id: "p1", label: "acme-billing", session_id: "s-need", permission_mode: "acceptEdits", changes: { files: 2, added: 4, removed: 1 } },
        { ...running, id: "p2", label: "field-notes", session_id: "s-work", permission_mode: "default" },
        { ...running, id: "p3", label: "docs-site", session_id: "s-idle", changes: { files: 0, added: 0, removed: 0 } },
        { ...exited, id: "p4", label: "weather-cli", session_id: "s-end", exit_code: 0 },
      ];
      world.live = [
        liveItem("s-need", {
          name: "acme-billing",
          git_branch: "fix-tax-rounding",
          pending_decision: { id: "d1", tool_name: "Bash", tool_input: {} },
        }),
        liveItem("s-work", { name: "field-notes", status: "working", last_message: "Reading notes" }),
        liveItem("s-idle", { name: "docs-site", git_branch: "main", last_message: "Fixed the install link" }),
      ];
    });

    const group = async (name: string) => within(await screen.findByRole("region", { name }));
    const card = (scope: ReturnType<typeof within>, name: string) =>
      scope.getByText(name).closest("li") as HTMLElement;

    it("groups the sessions under Needs you, Working and Idle and ended, each with its own dot shape", async () => {
      renderPage(world);

      const needs = await group("Needs you");
      const working = await group("Working");
      const idleAndEnded = await group("Idle and ended");
      expect(needs.getAllByRole("listitem")).toHaveLength(1);
      expect(card(needs, "acme-billing").querySelector("[data-shape='filled']")).not.toBeNull();
      expect(card(working, "field-notes").querySelector("[data-shape='spinner']")).not.toBeNull();
      expect(card(idleAndEnded, "docs-site").querySelector("[data-shape='ring']")).not.toBeNull();
      expect(card(idleAndEnded, "weather-cli").querySelector("[data-shape='square']")).not.toBeNull();
    });

    it("shows the dot, name, age, activity line and tags on a card that opens the conversation", async () => {
      renderPage(world);

      const needs = await group("Needs you");
      const acme = card(needs, "acme-billing");
      expect(acme).toHaveTextContent("Wants to use Bash");
      expect(acme.querySelector("time")).toBeInTheDocument();
      expect(within(acme).getByRole("link")).toHaveAttribute("href", "/terminals/p1");
      expect(within(acme).getByRole("img", { name: "Branch fix-tax-rounding" })).toHaveTextContent("fix-tax-rounding");
      expect(within(acme).getByRole("img", { name: "4 lines added, 1 removed" })).toHaveTextContent("+4−1");
      expect(within(acme).getByRole("img", { name: "Accept edits" })).toBeInTheDocument();
      expect(within(acme).getByRole("img", { name: "Runs on the PC" })).toBeInTheDocument();
    });

    it("shows no +/- tag on a card whose folder has no changes", async () => {
      renderPage(world);

      const working = await group("Working");
      const idleAndEnded = await group("Idle and ended");
      // field-notes has no counts at all; docs-site has counts of zero.
      expect(within(card(working, "field-notes")).queryByRole("img", { name: /added/ })).toBeNull();
      expect(within(card(idleAndEnded, "docs-site")).queryByRole("img", { name: /added/ })).toBeNull();
    });

    it("offers Resume only on the ended card, and sends it through the resume flow", async () => {
      renderPage(world);

      const idleAndEnded = await group("Idle and ended");
      const ended = card(idleAndEnded, "weather-cli");
      expect(ended).toHaveTextContent("Ended, exit code 0");
      expect(within(ended).getByRole("link")).toHaveAttribute("href", "/terminals/p4");
      expect(within(ended).queryByRole("img", { name: "Runs on the PC" })).toBeNull();
      expect(within(card(idleAndEnded, "docs-site")).queryByRole("button", { name: "Resume" })).toBeNull();

      fireEvent.click(within(ended).getByRole("button", { name: "Resume" }));

      await screen.findByText("terminal view");
      expect(resumeCall()?.body).toEqual({ session_id: "s-end" });
    });

    it("shows the model and task tags on a card, and Resume with a Crashed line on a crashed card", async () => {
      world.sessions = [
        { ...running, id: "p1", label: "acme-billing", session_id: "s-need", model: "Opus 5.5", task_count: 3 },
        { ...exited, id: "p4", label: "weather-cli", session_id: "s-end", ended_by: "crash", exit_code: 1, task_count: 2 },
      ];
      renderPage(world);

      const acme = card(await group("Needs you"), "acme-billing");
      expect(within(acme).getByRole("img", { name: "Model Opus 5.5" })).toHaveTextContent("Opus 5.5");
      expect(within(acme).getByRole("img", { name: "3 background tasks" })).toHaveTextContent("3 tasks");
      const idleAndEnded = await group("Idle and ended");
      const crashed = card(idleAndEnded, "weather-cli");
      expect(crashed).toHaveTextContent("Crashed, exit code 1");
      expect(crashed.querySelector("[data-shape='triangle']")).not.toBeNull();
      expect(within(crashed).queryByRole("img", { name: /background task/ })).toBeNull();
      expect(within(crashed).getByRole("button", { name: "Resume" })).toBeEnabled();
    });

    it("words one task as '1 task' and shows no model or task tag while they are unknown", async () => {
      world.sessions = [
        { ...running, id: "p1", label: "acme-billing", session_id: "s-need", model: "Opus 5.5", task_count: 1 },
        { ...running, id: "p2", label: "field-notes", session_id: "s-work" },
      ];
      renderPage(world);

      const acme = card(await group("Needs you"), "acme-billing");
      expect(within(acme).getByRole("img", { name: "1 background task" })).toHaveTextContent("1 task");
      const notes = card(await group("Working"), "field-notes");
      expect(within(notes).queryByRole("img", { name: /^Model/ })).toBeNull();
      expect(within(notes).queryByRole("img", { name: /background task/ })).toBeNull();
    });

    it("shows the relayed-prompts tag under its renamed label", async () => {
      world.live = world.live.map((item) => (item.session_id === "s-work" ? { ...item, auto_approve: true } : item));
      renderPage(world);

      const notes = card(await group("Working"), "field-notes");
      expect(within(notes).getByRole("img", { name: "Relayed prompts approved automatically" })).toBeInTheDocument();
    });

    it("lists the limit banner above the groups and still shows the sessions", async () => {
      world.running = 4;
      renderPage(world);

      const needs = await screen.findByRole("region", { name: "Needs you" });
      const note = await waitFor(() => {
        const found = document.getElementById("terminals-limit-note");
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      expect(note).toHaveTextContent("You have reached the limit of running sessions. End one to start another.");
      expect(note.compareDocumentPosition(needs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(card(within(needs), "acme-billing")).toBeVisible();
    });

    it("shows the limit banner above the empty state without hiding it", async () => {
      world.running = 4;
      world.sessions = [];
      renderPage(world);

      const empty = await screen.findByRole("region", { name: "No terminals yet" });
      const note = await waitFor(() => {
        const found = document.getElementById("terminals-limit-note");
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      expect(note.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("toggles the icon legend, which lists every indicator", async () => {
      renderPage(world);
      await group("Needs you");
      const toggle = screen.getByRole("button", { name: "What the icons mean" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("region", { name: "What the icons mean" })).toBeNull();

      fireEvent.click(toggle);

      expect(toggle).toHaveAttribute("aria-expanded", "true");
      const legend = within(screen.getByRole("region", { name: "What the icons mean" }));
      const entries = legend.getAllByRole("listitem").map((item) => item.textContent);
      expect(entries).toEqual([
        "Filled dot: waiting for you",
        "Spinning ring: working or starting",
        "Empty ring: idle",
        "Square: ended",
        "Triangle: crashed",
        "Branch or worktree",
        "Model",
        "Background tasks",
        "Cross: a task failed",
        "Tick: a task is done",
        "+−Lines added and removed",
        "Ask each time",
        "Accept edits",
        "Plan only",
        "Auto-approve",
        "Relayed prompts approved automatically",
        "Runs on the PC",
      ]);
      expect(legend.getAllByText("Auto-approve")).toHaveLength(1);

      fireEvent.click(toggle);

      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("region", { name: "What the icons mean" })).toBeNull();
    });

    it("opens the start form in a New session sheet, and Cancel closes it without starting", async () => {
      renderPage(world);
      await group("Needs you");
      expect(screen.queryByRole("dialog", { name: "New session" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "New session" }));

      const sheet = await screen.findByRole("dialog", { name: "New session" });
      expect(within(sheet).getByLabelText("Project")).toBeInTheDocument();
      expect(within(sheet).getByLabelText("Worktree")).toBeInTheDocument();
      // Visible labels over the pickers, and the choice group is named "Ask before".
      expect(within(sheet).getByText("Project")).toBeVisible();
      expect(within(sheet).getByText("Worktree")).toBeVisible();
      const askBefore = within(sheet).getByRole("radiogroup", { name: "Ask before" });
      expect(within(askBefore).getByRole("radio", { name: "Ask each time" })).toHaveAttribute("aria-checked", "true");
      expect(within(sheet).queryByRole("radio", { name: "New" })).toBeNull();
      expect(within(sheet).queryByRole("radio", { name: "Continue" })).toBeNull();
      await within(askBefore).findByRole("radio", { name: "Auto-approve" });

      fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("dialog", { name: "New session" })).toBeNull();
      expect(world.calls.some((call) => call.method === "POST" && call.url === "/api/terminals")).toBe(false);
    });
  });
});
