import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { ExternalTerminalRow, LiveSession, TerminalRow } from "../../api/types";
import { NewSessionProvider } from "./NewSessionProvider";
import { SessionsRail } from "./SessionsRail";
import { liveItem, portalRow, WAITING } from "./sessionFixtures";

const server = vi.hoisted(() => ({
  sessions: [] as unknown[],
  live: [] as unknown[],
  loaded: true,
  running: 2,
  max: 4,
  isLocal: true,
}));

vi.mock("../../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/queries")>()),
  useTerminals: () => ({
    data: { sessions: server.sessions, running: server.running, max_running: server.max },
    isSuccess: server.loaded,
    error: null,
  }),
  useMeta: () => ({ data: { is_local: server.isLocal, remote_mode: { enabled: true } } }),
  useDeviceId: () => ({ isPending: false, data: "device-1" }),
  useLive: () => ({ data: { sessions: server.live } }),
  useTerminalTargets: () => ({ data: { targets: [] }, isSuccess: true }),
}));

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderRail(path = "/terminals") {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <NewSessionProvider>
          <SessionsRail />
          <Routes>
            <Route path="*" element={<Where />} />
          </Routes>
        </NewSessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function setWorld(sessions: TerminalRow[], live: LiveSession[]) {
  server.sessions = sessions;
  server.live = live;
}

beforeEach(() => {
  // jsdom has no matchMedia: a wide window, where the New session form is a centred dialog.
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  server.loaded = true;
  server.running = 2;
  server.max = 4;
  server.isLocal = true;
  setWorld(
    [
      portalRow("p1", "docs-site"),
      portalRow("p2", "acme-billing"),
      portalRow("p3", "site-tools", { status: "exited", exit_code: 0, ended_at: "2026-11-23T10:30:00" }),
    ],
    [liveItem("p1", { last_message: "All done" }), liveItem("p2", { pending_decision: WAITING })],
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("SessionsRail", () => {
  it("shows the heading, a quiet New session button and the Paired devices link", () => {
    renderRail();

    const rail = screen.getByRole("complementary", { name: "Terminals" });
    expect(within(rail).getByRole("heading", { name: "Terminals" })).toBeInTheDocument();
    const newSession = within(rail).getByRole("button", { name: "New session" });
    expect(newSession).not.toHaveClass("button-primary");
    expect(within(rail).getByRole("link", { name: "Paired devices" })).toHaveAttribute("href", "/terminals/devices");
  });

  it("lists waiting sessions first, then the rest, with name, age and last line", () => {
    renderRail();

    const groups = screen.getAllByRole("region").map((group) => group.getAttribute("aria-label"));
    expect(groups).toEqual(["Needs you", "Idle and ended"]);
    const needs = screen.getByRole("region", { name: "Needs you" });
    expect(within(needs).getByRole("link", { name: /acme-billing/ })).toHaveTextContent("Wants to use Bash");
    const idle = screen.getByRole("region", { name: "Idle and ended" });
    expect(within(idle).getByRole("link", { name: /docs-site/ })).toHaveTextContent("All done");
  });

  it("marks only the open session's row with aria-current", () => {
    renderRail("/terminals/p1");

    expect(screen.getByRole("link", { name: /docs-site/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /acme-billing/ })).not.toHaveAttribute("aria-current");
  });

  it("marks no row open on the devices page", () => {
    renderRail("/terminals/devices");

    for (const link of screen.getAllByRole("link", { name: /docs-site|acme-billing/ })) {
      expect(link).not.toHaveAttribute("aria-current");
    }
  });

  it("opens a session's address when its row is picked", () => {
    renderRail();

    fireEvent.click(screen.getByRole("link", { name: /acme-billing/ }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/p2");
  });

  it("links an ended session to its page and keeps a Resume button beside it", () => {
    renderRail();

    expect(screen.getByRole("link", { name: /site-tools/ })).toHaveAttribute("href", "/terminals/p3");
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
  });

  it("opens an ended session's page when its row is picked", () => {
    renderRail();

    fireEvent.click(screen.getByRole("link", { name: /site-tools/ }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/p3");
  });

  it("does not link a session running in a terminal, which has no page", () => {
    const outside: ExternalTerminalRow = {
      id: "ext1",
      origin: "terminal",
      session_id: "session-ext1",
      label: "scratch",
      status: "running",
      started_at: "2026-11-23T11:00:00",
      ended_at: null,
      folder_exists: true,
      model: null,
      task_count: 0,
      changes: null,
    };
    setWorld([outside], []);
    renderRail();

    expect(screen.queryByRole("link", { name: /scratch/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
  });

  it("offers a quiet Resume beside a crashed row, outside the row's own click target", () => {
    setWorld([portalRow("p4", "acme-billing", { status: "exited", exit_code: 1, ended_by: "crash" })], []);
    renderRail();

    const resume = screen.getByRole("button", { name: "Resume" });
    expect(resume).toBeEnabled();
    expect(resume).not.toHaveClass("button-primary");
    expect(resume.closest("a, button:not(:scope)")).toBeNull();
    expect(screen.getByRole("region", { name: "Idle and ended" }).querySelector('[data-status="crashed"]')).not.toBeNull();
  });

  it("shows the model, task, branch, +/- and mode tags of a row, as a phone card does", () => {
    setWorld(
      [
        portalRow("p1", "docs-site", {
          model: "claude-opus-4-5",
          task_count: 1,
          permission_mode: "acceptEdits",
          changes: { files: 1, added: 1, removed: 1 },
        }),
      ],
      [liveItem("p1", { git_branch: "main" })],
    );
    renderRail();

    expect(screen.getByRole("img", { name: "Model Opus 4.5" })).toHaveTextContent("Opus 4.5");
    expect(screen.getByRole("img", { name: "1 background task" })).toHaveTextContent("1 task");
    expect(screen.getByRole("img", { name: "Branch main" })).toHaveTextContent("main");
    expect(screen.getByRole("img", { name: "1 line added, 1 removed" })).toHaveTextContent("+1−1");
    expect(screen.getByRole("img", { name: "Accept edits" })).toBeInTheDocument();
  });

  it("shows no model or task tag on a row without a model or tasks, nor a task tag on a crashed row", () => {
    setWorld(
      [
        portalRow("p1", "docs-site"),
        portalRow("p4", "acme-billing", { status: "exited", exit_code: 1, ended_by: "crash", task_count: 2 }),
      ],
      [],
    );
    renderRail();

    expect(screen.queryByRole("img", { name: /^Model / })).toBeNull();
    expect(screen.queryByRole("img", { name: /background task/ })).toBeNull();
  });

  it("shows Ended, exit code 0 and a Resume button on an ended row, and Crashed on a crashed one", () => {
    setWorld(
      [
        portalRow("p3", "site-tools", { status: "exited", exit_code: 0 }),
        portalRow("p4", "acme-billing", { status: "exited", exit_code: 1, ended_by: "crash" }),
      ],
      [],
    );
    renderRail();

    const group = within(screen.getByRole("region", { name: "Idle and ended" }));
    expect(group.getByText("Ended, exit code 0")).toBeInTheDocument();
    expect(group.getByText("Crashed, exit code 1")).toBeInTheDocument();
    expect(group.getAllByRole("button", { name: "Resume" })).toHaveLength(2);
  });

  it("says No sessions yet when the list is empty", () => {
    setWorld([], []);
    renderRail();

    expect(screen.getByText("No sessions yet.")).toBeInTheDocument();
  });

  it("does not say No sessions yet before the list has loaded", () => {
    server.loaded = false;
    setWorld([], []);
    renderRail();

    expect(screen.queryByText("No sessions yet.")).not.toBeInTheDocument();
  });

  it("opens the New session dialog from the rail button", () => {
    renderRail();

    fireEvent.click(screen.getByRole("button", { name: "New session" }));

    expect(screen.getByRole("dialog", { name: "New session" })).toBeInTheDocument();
  });

  describe("session limit", () => {
    const note = () => document.getElementById("terminals-limit-note");
    const LIMIT = "You have reached the limit of running sessions. End one to start another.";

    it("shows how many sessions run and keeps New session enabled below the limit", () => {
      renderRail();

      expect(screen.getByText("2 of 4 sessions running on this PC")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New session" })).toBeEnabled();
      expect(screen.queryByRole("link", { name: "Change the limit in Settings" })).not.toBeInTheDocument();
    });

    it("shows the limit sentence, a Settings link and a disabled New session at the limit on the PC", () => {
      server.running = 4;
      renderRail();

      expect(note()).toHaveTextContent(LIMIT);
      expect(screen.queryByText(/sessions running on this PC/)).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Change the limit in Settings" })).toHaveAttribute(
        "href",
        "/settings#terminals",
      );
      const newSession = screen.getByRole("button", { name: "New session" });
      expect(newSession).toBeDisabled();
      expect(newSession).toHaveAttribute("title", LIMIT);
      fireEvent.click(newSession);
      expect(screen.queryByRole("dialog", { name: "New session" })).not.toBeInTheDocument();
    });

    it("shows the sentence without the Settings link at the limit on a paired device", () => {
      server.running = 4;
      server.isLocal = false;
      renderRail();

      expect(note()).toHaveTextContent(LIMIT);
      expect(screen.queryByRole("link", { name: "Change the limit in Settings" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
    });

    it("enables New session again once the counts drop below the limit", () => {
      server.running = 4;
      const view = renderRail();
      expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
      view.unmount();

      server.running = 3;
      renderRail();

      expect(screen.getByText("3 of 4 sessions running on this PC")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New session" })).toBeEnabled();
    });

    it("disables an ended row's Resume with the limit sentence as its reason, but not the row's link", () => {
      server.running = 4;
      renderRail();

      const resume = screen.getByRole("button", { name: "Resume" });
      expect(resume).toBeDisabled();
      expect(resume).toHaveAttribute("title", LIMIT);
      expect(screen.getByRole("link", { name: /site-tools/ })).toHaveAttribute("href", "/terminals/p3");
    });

    it("keeps the folder-gone reason first when both reasons apply", () => {
      server.running = 4;
      setWorld([portalRow("p3", "site-tools", { status: "exited", exit_code: 0, folder_exists: false })], []);
      renderRail();

      expect(screen.getByRole("button", { name: "Resume" })).toHaveAttribute(
        "title",
        "The session's folder no longer exists.",
      );
    });
  });
});
