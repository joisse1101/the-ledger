import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { SessionRow } from "../../lib/terminalRows";
import { SessionSheet } from "./SessionSheet";

function row(overrides: Partial<SessionRow>): SessionRow {
  return {
    id: "a",
    name: "alpha",
    status: "idle",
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
    ...overrides,
  };
}

const ROWS = [
  row({ id: "a", name: "alpha", status: "needs-you", activity: "Wants to use Bash", activityAt: "2026-12-08T11:59:00Z", age: "48 s" }),
  row({ id: "b", name: "beta", status: "working", activity: "Fixed the rounding", age: "2 min" }),
  // No live data: no last message, so the row shows when the session started.
  row({ id: "c", name: "gamma", status: "idle", activity: "", activityAt: "2026-12-08T09:00:00Z", age: "3 h" }),
];

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function setup(open = true) {
  const onClose = vi.fn();
  const view = render(
    <MemoryRouter initialEntries={["/terminals/a"]}>
      <SessionSheet open={open} rows={ROWS} currentId="a" onClose={onClose} />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  const dialog = view.container.querySelector("dialog") as HTMLDialogElement;
  return { ...view, dialog, onClose };
}

describe("SessionSheet", () => {
  it("is a modal dialog titled Your terminals with a row per session and its status word", () => {
    setup();

    const dialog = screen.getByRole("dialog", { name: "Your terminals" });
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("alpha");
    expect(rows[0]).toHaveTextContent("Wants to use Bash");
    expect(rows[0]).toHaveTextContent("Waiting for you");
    expect(rows[1]).toHaveTextContent("Working");
    expect(rows[2]).toHaveTextContent("Idle");
  });

  it("opens that session and closes when a row is picked", () => {
    const { onClose } = setup();

    fireEvent.click(screen.getByRole("link", { name: /beta/ }));

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals/b");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opens the Terminals list from the last button", () => {
    const { onClose } = setup();

    const all = screen.getByRole("link", { name: "All terminals and new session" });
    expect(all).toHaveAttribute("href", "/terminals");
    fireEvent.click(all);

    expect(screen.getByTestId("where")).toHaveTextContent("/terminals");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape without closing itself", () => {
    const { dialog, onClose } = setup();

    const cancel = new Event("cancel", { cancelable: true });
    fireEvent(dialog, cancel);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(cancel.defaultPrevented).toBe(true);
  });

  it("closes on a click on the scrim", () => {
    const { dialog, onClose } = setup();

    fireEvent.click(dialog);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows when a session without live data started, in place of a last message", () => {
    setup();

    const gamma = screen.getAllByRole("listitem")[2];
    expect(gamma).toHaveTextContent("3 h");
    expect(gamma.querySelector("time")).toHaveAttribute("datetime", "2026-12-08T09:00:00Z");
    expect(gamma).not.toHaveTextContent("·");
  });

  it("stays closed until opened", () => {
    const { dialog } = setup(false);

    expect(dialog.open).toBe(false);
  });
});
