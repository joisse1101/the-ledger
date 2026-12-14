import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { NewSessionProvider } from "./NewSessionProvider";
import { SessionsRail } from "./SessionsRail";
import { LIMIT_SENTENCE } from "./useSessionLimit";

// jsdom has no IndexedDB: an empty in-memory stand-in for the device key store.
vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

vi.mock("../../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/queries")>()),
  useTerminals: () => ({ data: { sessions: [], running: 0, max_running: 4 }, isSuccess: true, error: null }),
  useMeta: () => ({ data: { is_local: true, remote_mode: { enabled: true } } }),
  useDeviceId: () => ({ isPending: false, data: "device-1" }),
  useLive: () => ({ data: { sessions: [] } }),
}));

const TARGETS = [
  { id: "t1", label: "mock-shop", kind: "project", path: "C:\\mock-shop", project_path: "C:\\mock-shop", has_live_session: false },
  { id: "t2", label: "mock-blog", kind: "project", path: "C:\\mock-blog", project_path: "C:\\mock-blog", has_live_session: false },
];

interface Call {
  method: string;
  url: string;
  body: unknown;
}

let calls: Call[];
/** The window width the matchMedia stub reports. */
let windowWidth: number;
/** Settles the answer of the next start request, so a test decides when and how it arrives. */
let answerStart: (response: Response) => void;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

beforeEach(() => {
  calls = [];
  windowWidth = 1280;
  // jsdom has no matchMedia: answer min-width and max-width queries from `windowWidth`.
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = /min-width: ([\d.]+)px/.exec(query);
    const max = /max-width: ([\d.]+)px/.exec(query);
    const matches = min ? windowWidth >= Number(min[1]) : max ? windowWidth <= Number(max[1]) : false;
    return { matches, addEventListener: () => {}, removeEventListener: () => {} };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      if (url === "/api/terminals/targets") return Promise.resolve(json({ targets: TARGETS }));
      if (url === "/api/terminals" && method === "POST") {
        return new Promise<Response>((resolve) => {
          answerStart = resolve;
        });
      }
      return Promise.resolve(json({ id: "new1" }));
    }),
  );
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openDialog() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/terminals"]}>
        <NewSessionProvider>
          <SessionsRail />
          <Routes>
            <Route path="*" element={<Where />} />
          </Routes>
        </NewSessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "New session" }));
  await waitFor(() => expect(screen.getByRole("option", { name: "mock-shop" })).toBeInTheDocument());
}

async function respond(response: Response, nth = 1) {
  await waitFor(() => expect(startCalls()).toHaveLength(nth));
  await act(async () => answerStart(response));
}

const startCalls = () => calls.filter((call) => call.method === "POST" && call.url === "/api/terminals");
const endCalls = () => calls.filter((call) => call.method === "DELETE");

/** The one "New session" surface, found by its variant mark among the page's other dialogs. */
function newSessionSurface(): HTMLElement {
  const surface = document.querySelector<HTMLElement>("dialog[data-variant]");
  if (!surface) throw new Error("The New session surface is not mounted.");
  return surface;
}

describe("the form's surface", () => {
  it.each([
    [1440, "dialog"],
    [768, "dialog"],
    [390, "sheet"],
  ])("is a %i px window's %s", async (width, variant) => {
    windowWidth = width;
    await openDialog();

    const surface = newSessionSurface();
    expect(surface).toHaveAttribute("data-variant", variant);
    expect(within(surface).getByRole("heading", { name: "New session", hidden: true })).toBeInTheDocument();
    expect(within(surface).getByRole("button", { name: "Cancel", hidden: true })).toBeInTheDocument();
    expect(within(surface).getByRole("button", { name: "Start", hidden: true })).toBeInTheDocument();
  });

  it("closes the dialog on Esc", async () => {
    await openDialog();
    fireEvent(newSessionSurface(), new Event("cancel", { cancelable: true }));

    expect(screen.queryByRole("option", { name: "mock-shop" })).toBeNull();
  });
});

describe("a pending start", () => {
  it("closes the dialog, shows a Starting row, and opens the conversation on success", async () => {
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(screen.queryByRole("option", { name: "mock-shop" })).toBeNull();
    const row = screen.getByRole("status");
    expect(row).toHaveTextContent("mock-shop");
    expect(row).toHaveTextContent("Starting…");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    await respond(json({ id: "new1" }));

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/terminals/new1"));
    expect(screen.queryByRole("status")).toBeNull();
    expect(endCalls()).toHaveLength(0);
  });

  it("stops waiting on Cancel and ends the session when its answer arrives later", async () => {
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("status")).toBeNull();
    expect(endCalls()).toHaveLength(0);

    await respond(json({ id: "new1" }));

    await waitFor(() => expect(endCalls().map((call) => call.url)).toEqual(["/api/terminals/new1"]));
    expect(screen.getByTestId("where")).toHaveTextContent("/terminals");
    expect(screen.getByTestId("where")).not.toHaveTextContent("new1");
  });

  it("stays quiet when the answer to a cancelled start is a failure", async () => {
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await respond(json({ detail: "boom" }, 500));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("option", { name: "mock-shop" })).toBeNull();
    expect(endCalls()).toHaveLength(0);
  });
});

describe("a failed start", () => {
  async function startAndFail(status: number, body: Record<string, unknown>) {
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await respond(json(body, status));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  }

  it.each([
    ["folder_missing", 409, "That folder no longer exists"],
    ["worktree_exists", 409, "Couldn't make the worktree. That name is taken."],
    ["limit", 409, LIMIT_SENTENCE],
  ])("reopens the dialog with the %s sentence and Try again", async (reason, status, sentence) => {
    await openDialog();
    await startAndFail(status, { detail: "server text that is not shown", reason });

    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("shows the server's message when there is no known reason", async () => {
    await openDialog();
    await startAndFail(500, { detail: "could not start Claude Code: it broke" });

    expect(screen.getByRole("alert")).toHaveTextContent("could not start Claude Code: it broke");
  });

  it("keeps a dialog the user opened meanwhile, without the failure notice", async () => {
    await openDialog();
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "C:\\mock-blog" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(startCalls()).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    await waitFor(() => expect(screen.getByRole("option", { name: "mock-shop" })).toBeInTheDocument());
    await act(async () => answerStart(json({ detail: "boom", reason: "limit" }, 409)));

    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByLabelText("Project")).not.toHaveDisplayValue("mock-blog");
  });

  it("keeps the project, the new worktree and the mode, and a retry with another project sends it", async () => {
    await openDialog();
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "C:\\mock-blog" } });
    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "+ new…" } });
    fireEvent.change(screen.getByLabelText("Worktree name"), { target: { value: "fix-tax" } });
    fireEvent.click(screen.getByRole("radio", { name: "Accept edits" }));
    await startAndFail(409, { detail: "x", reason: "worktree_exists" });

    expect(screen.getByLabelText("Project")).toHaveDisplayValue("mock-blog");
    expect(screen.getByLabelText("Worktree")).toHaveDisplayValue("+ new…");
    expect(screen.getByLabelText("Worktree name")).toHaveValue("fix-tax");
    expect(screen.getByRole("radio", { name: "Accept edits" })).toBeChecked();

    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "C:\\mock-shop" } });
    fireEvent.change(screen.getByLabelText("Worktree"), { target: { value: "t1" } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(startCalls()).toHaveLength(2));

    expect(startCalls()[0].body).toEqual({
      target_id: "t2",
      mode: "new",
      permission_mode: "acceptEdits",
      new_worktree: { name: "fix-tax", type: "feat" },
    });
    expect(startCalls()[1].body).toEqual({ target_id: "t1", mode: "new", permission_mode: "acceptEdits" });
    expect(screen.getByRole("status")).toHaveTextContent("mock-shop");
  });
});
