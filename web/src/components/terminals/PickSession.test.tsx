import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { ExternalTerminalRow } from "../../api/types";
import { PickSession } from "./PickSession";
import { liveItem, portalRow, WAITING } from "./sessionFixtures";

const server = vi.hoisted(() => ({ sessions: [] as unknown[], live: [] as unknown[] }));

vi.mock("../../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/queries")>()),
  useTerminals: () => ({ data: { sessions: server.sessions }, isSuccess: true, error: null }),
  useLive: () => ({ data: { sessions: server.live } }),
}));

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderPick() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/terminals"]}>
        <Routes>
          <Route path="/terminals" element={<PickSession />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  server.sessions = [portalRow("p1", "docs-site"), portalRow("p2", "field-notes")];
  server.live = [liveItem("p1"), liveItem("p2", { status: "working" })];
});

describe("PickSession", () => {
  it("reads Pick a session and no waiting line when none waits", () => {
    renderPick();

    expect(screen.getByRole("heading", { name: "Pick a session" })).toBeInTheDocument();
    expect(screen.queryByText("One of your sessions is waiting for you.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("adds the waiting line and an Open button for a waiting session", () => {
    server.sessions = [portalRow("p1", "docs-site"), portalRow("p2", "acme-billing")];
    server.live = [liveItem("p1"), liveItem("p2", { pending_decision: WAITING })];
    renderPick();

    expect(screen.getByText("One of your sessions is waiting for you.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open acme-billing" }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/p2");
  });

  it("opens the first waiting session in the list's order when several wait", () => {
    server.sessions = [portalRow("p1", "docs-site"), portalRow("p2", "acme-billing"), portalRow("p3", "field-notes")];
    server.live = [liveItem("p1"), liveItem("p2", { pending_decision: WAITING }), liveItem("p3", { pending_decision: WAITING })];
    renderPick();

    expect(screen.getByRole("button", { name: "Open acme-billing" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open field-notes" })).not.toBeInTheDocument();
  });

  it("ignores an ended session, even one the live feed still reports as waiting", () => {
    server.sessions = [portalRow("p1", "docs-site", { status: "exited", exit_code: 0, ended_at: "2026-11-23T10:30:00" })];
    server.live = [liveItem("p1", { pending_decision: WAITING })];
    renderPick();

    expect(screen.queryByText("One of your sessions is waiting for you.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("skips a waiting terminal session that has no page to open", () => {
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
    server.sessions = [outside, portalRow("p1", "docs-site")];
    server.live = [liveItem("ext1", { session_id: "session-ext1", pending_decision: WAITING }), liveItem("p1")];
    renderPick();

    expect(screen.queryByText("One of your sessions is waiting for you.")).not.toBeInTheDocument();
  });
});
