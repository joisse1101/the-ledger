import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SessionDetailsSheet, type SessionDetails } from "./SessionDetailsSheet";

const DETAILS: SessionDetails = {
  folder: "C:\\Users\\alice\\mock-billing",
  worktree: "fix-tax-rounding",
  branch: "fix-tax-rounding",
  model: "claude-opus-4-5",
  askBefore: "Accept edits",
  startedAt: "13:05",
};

function renderSheet(details: Partial<SessionDetails> = {}, onClose = vi.fn()) {
  render(<SessionDetailsSheet open details={{ ...DETAILS, ...details }} onClose={onClose} />);
  return onClose;
}

const rows = () =>
  Array.from(within(screen.getByRole("dialog", { name: "Session details" })).getAllByRole("term")).map(
    (term) => term.textContent,
  );

describe("SessionDetailsSheet", () => {
  it("lists folder, worktree, branch, model, ask before and running", () => {
    renderSheet();

    expect(rows()).toEqual(["Folder", "Worktree", "Branch", "Model", "Ask before", "Running"]);
    const dialog = screen.getByRole("dialog", { name: "Session details" });
    expect(dialog).toHaveTextContent("Opus 4.5");
    expect(dialog).toHaveTextContent("Accept edits");
    expect(dialog).toHaveTextContent("On the PC, started 13:05");
  });

  it("leaves out the rows without a value and says Project folder for no worktree", () => {
    renderSheet({ model: null, branch: "", askBefore: null, worktree: null, startedAt: null });

    expect(rows()).toEqual(["Folder", "Worktree", "Running"]);
    const dialog = screen.getByRole("dialog", { name: "Session details" });
    expect(dialog).toHaveTextContent("Project folder");
    expect(dialog).toHaveTextContent("On the PC");
  });

  it("closes from the backdrop but not from a click inside", () => {
    const onClose = renderSheet();

    fireEvent.click(screen.getByText("Folder"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("dialog", { name: "Session details" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
