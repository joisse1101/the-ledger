import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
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

/** A ResizeObserver whose callback the test fires to report the strip's width. */
let reportWidth: (width: number) => void = () => {};

function stubResizeObserver() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        reportWidth = (width) => act(() => callback([{ contentRect: { width } }]));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("SessionStrip", () => {
  it("shows a chip per session, marks the current one and switches on a tap", () => {
    renderStrip([row("a", "idle", "alpha"), row("b", "working", "beta")], "a");

    expect(screen.getByRole("navigation", { name: "Your terminals" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /alpha/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /beta/ })).not.toHaveAttribute("aria-current");

    fireEvent.click(screen.getByRole("link", { name: /beta/ }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/b");
  });

  it("puts sessions that need the user first, then working, then idle", () => {
    renderStrip([row("i", "idle"), row("w", "working"), row("n", "needs-you")], "i");

    const names = screen.getAllByRole("link").map((link) => link.textContent);
    expect(names).toEqual(["n, Waiting for you", "w, Working", "i, Idle"]);
  });

  it("shows three chips and a chip naming the 3 hidden ones when only three fit", () => {
    stubResizeObserver();
    const rows = ["s1", "s2", "s3", "s4", "s5", "s6"].map((id) => row(id, "idle", `terminal-${id}`));
    renderStrip(rows, "s1");
    reportWidth(440);

    expect(screen.getAllByRole("link", { name: /terminal-/ })).toHaveLength(3);
    const more = screen.getByRole("link", { name: "3 more terminals. Open the terminals list" });
    expect(more).toHaveAttribute("href", "/terminals");
  });

  it("shows two chips and the more-chip on a 390 px phone, even with long names", () => {
    stubResizeObserver();
    const rows = ["portal-2", "portal-1", "portal-3"].map((id) => row(id, "idle", `${id}-feat/phone-session-strip`));
    renderStrip(rows, "portal-2");
    reportWidth(343);

    expect(screen.getAllByRole("link", { name: /portal-/ })).toHaveLength(2);
    expect(screen.getByRole("link", { name: "1 more terminals. Open the terminals list" })).toBeInTheDocument();
  });

  it("keeps the current session visible when it would not fit", () => {
    stubResizeObserver();
    const rows = ["s1", "s2", "s3", "s4", "s5", "s6"].map((id) => row(id, "idle", `terminal-${id}`));
    renderStrip(rows, "s6");
    reportWidth(440);

    expect(screen.getByRole("link", { name: /terminal-s6/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getAllByRole("link", { name: /terminal-/ })).toHaveLength(3);
  });

  it("shows no more-chip when every chip fits", () => {
    stubResizeObserver();
    renderStrip([row("a", "idle"), row("b", "idle")], "a");
    reportWidth(600);

    expect(screen.queryByRole("link", { name: /more terminals/ })).not.toBeInTheDocument();
  });

  it("draws the three statuses as different shapes", () => {
    const { container } = renderStrip([row("n", "needs-you"), row("w", "working"), row("i", "idle")], "n");

    const shapes = Array.from(container.querySelectorAll("[data-shape]")).map((dot) => dot.getAttribute("data-shape"));
    expect(new Set(shapes).size).toBe(3);
  });
});
