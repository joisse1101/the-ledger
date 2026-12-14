import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { liveItem, portalRow, WAITING } from "../components/terminals/sessionFixtures";
import type { ViewportClass } from "../hooks/useViewportClass";
import { TerminalsIndex } from "./TerminalsIndex";
import { TerminalsLayout } from "./TerminalsLayout";

const world = vi.hoisted(() => ({
  viewport: "wide" as ViewportClass,
  sessions: [] as unknown[],
  live: [] as unknown[],
  terminalFetch: vi.fn(),
}));

const TARGET = {
  id: "t1",
  label: "docs-site",
  kind: "project",
  path: "/work/docs-site",
  project_path: "/work/docs-site",
  has_live_session: false,
};

vi.mock("../hooks/useViewportClass", () => ({ useViewportClass: () => world.viewport }));
vi.mock("../hooks/useTerminalAccess", () => ({ useTerminalAccess: () => "ready" }));
vi.mock("../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/queries")>()),
  useTerminals: () => ({ data: { sessions: world.sessions }, isSuccess: true, error: null }),
  useLive: () => ({ data: { sessions: world.live } }),
  useTerminalTargets: () => ({ data: { targets: [TARGET] }, isSuccess: true }),
}));
vi.mock("../api/deviceAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/deviceAuth")>()),
  deviceAuth: { terminalFetch: world.terminalFetch },
}));
// The phone list and the session page have their own tests; here they only mark where they render.
vi.mock("./TerminalsPage", () => ({ TerminalsPage: () => <p>phone list</p> }));

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderShell(path = "/terminals") {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/terminals" element={<TerminalsLayout />}>
            <Route index element={<TerminalsIndex />} />
            <Route path="devices" element={<p>devices page</p>} />
            <Route path=":id" element={<p>session page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  world.viewport = "wide";
  world.sessions = [portalRow("p1", "docs-site"), portalRow("p2", "acme-billing")];
  world.live = [liveItem("p1"), liveItem("p2", { pending_decision: WAITING })];
  world.terminalFetch.mockResolvedValue({ id: "new1" });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("TerminalsLayout, wide", () => {
  it("shows the rail beside the Pick a session message", () => {
    renderShell();

    const rail = screen.getByRole("complementary", { name: "Terminals" });
    expect(within(rail).getByRole("link", { name: /docs-site/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pick a session" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Terminal sections" })).not.toBeInTheDocument();
  });

  it("shows the empty state when no session is listed", () => {
    world.sessions = [];
    world.live = [];

    renderShell();

    expect(screen.getByRole("heading", { name: "No terminals yet" })).toBeInTheDocument();
    expect(screen.getByText("No sessions yet.")).toBeInTheDocument();
  });

  it("opens a row in the right column, changes the address and keeps the rail", () => {
    renderShell();

    fireEvent.click(screen.getByRole("link", { name: /docs-site/ }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/p1");
    expect(screen.getByText("session page")).toBeInTheDocument();
    const rail = screen.getByRole("complementary", { name: "Terminals" });
    expect(within(rail).getByRole("link", { name: /docs-site/ })).toHaveAttribute("aria-current", "page");
  });

  it("marks the open row for an id holding a percent sign, without decoding the address twice", () => {
    world.sessions = [portalRow("a%b", "odd-id")];
    world.live = [];

    renderShell("/terminals/a%25b");

    const rail = screen.getByRole("complementary", { name: "Terminals" });
    expect(within(rail).getByRole("link", { name: /odd-id/ })).toHaveAttribute("aria-current", "page");
  });

  it("shows the devices page in the right column from the rail's link, with no row open", () => {
    renderShell();

    fireEvent.click(screen.getByRole("link", { name: "Paired devices" }));

    expect(screen.getByText("devices page")).toBeInTheDocument();
    const rail = screen.getByRole("complementary", { name: "Terminals" });
    expect(within(rail).queryByRole("link", { current: "page" })).not.toBeInTheDocument();
  });
});

describe("TerminalsLayout, new session dialog", () => {
  it("closes after a session starts and opens that session's address", async () => {
    world.sessions = [];
    world.live = [];
    renderShell();

    fireEvent.click(screen.getAllByRole("button", { name: "New session" })[0]);
    const dialog = screen.getByRole("dialog", { name: /new session/i });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/terminals/new1"));
    expect(screen.queryByRole("dialog", { name: /new session/i })).not.toBeInTheDocument();
    expect(world.terminalFetch).toHaveBeenCalledTimes(1);
  });
});

describe("TerminalsLayout, medium", () => {
  beforeEach(() => {
    world.viewport = "medium";
  });

  it("shows the strip of status dots with a menu button, and no rail until the drawer opens", () => {
    renderShell();

    const strip = screen.getByRole("navigation", { name: "Terminals" });
    expect(within(strip).getByRole("button", { name: "Show terminals list" })).toBeInTheDocument();
    expect(within(strip).getByRole("link", { name: "acme-billing, Waiting for you" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Terminals" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pick a session" })).toBeInTheDocument();
  });

  it("labels the dot of an ended session and keeps it out of the tab order", () => {
    world.sessions = [portalRow("p1", "docs-site"), portalRow("p3", "old-run", { status: "exited", exit_code: 0 })];
    world.live = [liveItem("p1")];
    renderShell();

    const strip = screen.getByRole("navigation", { name: "Terminals" });
    const ended = within(strip).getByRole("img", { name: "old-run, Ended" });
    expect(ended.tagName).not.toBe("A");
    expect(ended).not.toHaveAttribute("tabindex");
    expect(within(strip).getByRole("link", { name: "docs-site, Idle" })).toBeInTheDocument();
  });

  it("labels the dot of a crashed session Crashed with the triangle shape", () => {
    world.sessions = [portalRow("p3", "bad-run", { status: "exited", exit_code: 1, ended_by: "crash" })];
    world.live = [];
    renderShell();

    const strip = screen.getByRole("navigation", { name: "Terminals" });
    const crashed = within(strip).getByRole("img", { name: "bad-run, Crashed" });
    expect(crashed.querySelector('[data-shape="triangle"]')).not.toBeNull();
  });

  it("opens the new-session dialog from the strip's plus button", () => {
    renderShell();

    const strip = screen.getByRole("navigation", { name: "Terminals" });
    fireEvent.click(within(strip).getByRole("button", { name: "New session" }));

    expect(screen.getByRole("dialog", { name: /new session/i })).toBeInTheDocument();
  });

  it("opens a session from its dot without opening the drawer", () => {
    renderShell();

    fireEvent.click(screen.getByRole("link", { name: "docs-site, Idle" }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/p1");
    expect(screen.queryByRole("complementary", { name: "Terminals" })).not.toBeInTheDocument();
  });

  it("opens the rail as a drawer from the menu button", () => {
    renderShell("/terminals/p1");

    fireEvent.click(screen.getByRole("button", { name: "Show terminals list" }));

    const drawer = screen.getByRole("dialog", { name: "Terminals list" });
    expect(within(drawer).getByRole("complementary", { name: "Terminals" })).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Paired devices" })).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "New session" })).toBeInTheDocument();
  });

  it("closes the drawer and shows the session when a row is picked", () => {
    renderShell("/terminals/p1");
    fireEvent.click(screen.getByRole("button", { name: "Show terminals list" }));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: /acme-billing/ }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/p2");
    expect(document.querySelector("dialog")).not.toHaveAttribute("open");
  });

  it("closes the drawer when a session is started from it", async () => {
    renderShell("/terminals/p1");
    fireEvent.click(screen.getByRole("button", { name: "Show terminals list" }));
    const dialog = document.querySelector("dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(true);

    fireEvent.click(within(dialog).getByRole("button", { name: "New session" }));
    const sheet = screen.getByRole("dialog", { name: /new session/i });
    fireEvent.click(within(sheet).getByRole("button", { name: "Start" }));

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/terminals/new1"));
    await waitFor(() => expect(dialog.open).toBe(false));
  });

  it("closes the drawer on Escape and on a click on the scrim", () => {
    renderShell("/terminals/p1");
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Show terminals list" }));
    const dialog = document.querySelector("dialog") as HTMLDialogElement;

    open();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(dialog.open).toBe(false);

    open();
    expect(dialog.open).toBe(true);
    fireEvent.click(dialog);
    expect(dialog.open).toBe(false);
  });
});

describe("TerminalsLayout, narrow", () => {
  beforeEach(() => {
    world.viewport = "narrow";
  });

  it("keeps the heading, the tabs and the phone list, with no rail or strip", () => {
    renderShell();

    expect(screen.getByRole("heading", { name: "Terminals" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Terminal sections" })).toBeInTheDocument();
    expect(screen.getByText("phone list")).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show terminals list" })).not.toBeInTheDocument();
  });

  it("renders an open session without the heading and the tabs", () => {
    renderShell("/terminals/p1");

    expect(screen.getByText("session page")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Terminal sections" })).not.toBeInTheDocument();
  });
});
