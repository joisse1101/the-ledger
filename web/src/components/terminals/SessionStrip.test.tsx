import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { SessionRow, SessionStatus } from "../../lib/terminalRows";
import { SessionStrip } from "./SessionStrip";

function row(id: string, status: SessionStatus, name = id): SessionRow {
  return {
    id,
    name,
    status,
    activity: "",
    activityAt: null,
    age: "--",
    branch: "",
    mode: null,
    model: null,
    taskCount: 0,
    onPc: true,
    autoApprove: false,
    changes: null,
  };
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderStrip(rows: SessionRow[], currentId: string) {
  return render(
    <MemoryRouter initialEntries={[`/terminals/${currentId}`]}>
      <SessionStrip rows={rows} currentId={currentId} />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SessionStrip", () => {
  it("shows a chip per session, marks the current one and switches on a tap", () => {
    renderStrip([row("a", "idle", "alpha"), row("b", "working", "beta")], "a");

    expect(screen.getByRole("navigation", { name: "Your terminals" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /alpha/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /beta/ })).not.toHaveAttribute("aria-current");

    fireEvent.click(screen.getByRole("link", { name: /beta/ }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/b");
  });

  it("puts sessions that need the user first, then working", () => {
    renderStrip([row("i", "idle"), row("w", "working"), row("n", "needs-you")], "n");

    const names = screen.getAllByRole("link").map((link) => link.textContent);
    expect(names).toEqual(["n, Waiting for you", "w, Working", "…"]);
  });

  const six = ["s1", "s2", "s3", "s4", "s5", "s6"].map((id) => row(id, "idle", `terminal-${id}`));

  it("shows two chips and a chip naming the 4 more when six sessions are listed", () => {
    renderStrip(six, "s1");

    expect(screen.getAllByRole("link", { name: /terminal-/ })).toHaveLength(2);
    const more = screen.getByRole("link", { name: "4 more terminals. Open the terminals list" });
    expect(more).toHaveAttribute("href", "/terminals");
  });

  it("keeps the open session's chip when it is deep in the list", () => {
    renderStrip(six, "s5");

    expect(screen.getByRole("link", { name: /terminal-s5/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /terminal-s1/ })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /terminal-/ })).toHaveLength(2);
  });

  it("shows both chips and no more-chip for two sessions", () => {
    renderStrip([row("a", "idle"), row("b", "idle")], "a");

    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /more terminals/ })).not.toBeInTheDocument();
  });

  it("draws the three statuses as different shapes", () => {
    renderStrip([row("n", "needs-you"), row("w", "working")], "n");
    renderStrip([row("i", "idle")], "i");

    const shapes = Array.from(document.querySelectorAll("[data-shape]")).map((dot) => dot.getAttribute("data-shape"));
    expect(new Set(shapes).size).toBe(3);
  });
});
