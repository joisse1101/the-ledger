import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SessionHeader } from "./SessionHeader";

type HeaderProps = Parameters<typeof SessionHeader>[0];

const STARTED = new Date(2026, 10, 23, 13, 5).toISOString();

function renderHeader(overrides: Partial<HeaderProps> = {}) {
  const props: HeaderProps = {
    narrow: false,
    name: "billing",
    branch: "fix-tax-rounding",
    model: "claude-opus-4-5",
    worktree: "fix-tax-rounding",
    folder: "C:\\Users\\alice\\mock-billing\\.trees\\fix-tax-rounding",
    startedAt: STARTED,
    askBefore: "Ask each time",
    stateText: "Connected · Ask each time",
    waiting: 0,
    onSwitch: vi.fn(),
    ...overrides,
  };
  render(
    <MemoryRouter>
      <SessionHeader {...props} />
    </MemoryRouter>,
  );
  return props;
}

describe("SessionHeader on a wide screen", () => {
  it("shows the branch, where it runs and the start time under the name", () => {
    renderHeader();

    expect(screen.getByRole("heading", { name: "billing" })).toBeInTheDocument();
    expect(screen.getByText("fix-tax-rounding · Running on the PC · started 13:05")).toBeInTheDocument();
  });

  it("shows the Model chip, the Worktree chip and the folder path", () => {
    renderHeader();

    expect(screen.getByText("Model").parentElement).toHaveTextContent("Model Opus 4.5");
    expect(screen.getByText("Worktree").parentElement).toHaveTextContent("Worktree fix-tax-rounding");
    expect(screen.getByText(/mock-billing/)).toBeInTheDocument();
  });

  it("shows an unknown model id as received", () => {
    renderHeader({ model: "mock-model-x" });

    expect(screen.getByText("Model").parentElement).toHaveTextContent("Model mock-model-x");
  });

  it("leaves out the Model chip while the model is unknown", () => {
    renderHeader({ model: null });

    expect(screen.queryByText("Model")).not.toBeInTheDocument();
  });

  it("reads Project folder when the session has no worktree", () => {
    renderHeader({ worktree: null });

    expect(screen.getByText("Worktree").parentElement).toHaveTextContent("Worktree Project folder");
  });

  it("omits the branch from the line when it is unknown", () => {
    renderHeader({ branch: "" });

    expect(screen.getByText("Running on the PC · started 13:05")).toBeInTheDocument();
  });

  it("has no info or switch button", () => {
    renderHeader();

    expect(screen.queryByRole("button", { name: /Session details/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch terminal/ })).not.toBeInTheDocument();
  });
});

describe("SessionHeader on a phone", () => {
  it("shows the worktree and the model on the second line, not the branch", () => {
    renderHeader({ narrow: true });

    expect(screen.getByText("fix-tax-rounding · Opus 4.5")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Terminals" })).toHaveAttribute("href", "/terminals");
  });

  it("shows only the worktree while the model is unknown", () => {
    renderHeader({ narrow: true, model: null, worktree: null });

    expect(screen.getByText("Project folder", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText(/ · /)).not.toBeInTheDocument();
  });

  it("names the switch button for the sessions waiting", () => {
    const { onSwitch } = renderHeader({ narrow: true, waiting: 2 });

    const button = screen.getByRole("button", { name: "Switch terminal, 2 waiting for you" });
    expect(button).toHaveTextContent("2");
    fireEvent.click(button);
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it("names the switch button plainly when no session waits", () => {
    renderHeader({ narrow: true });

    expect(screen.getByRole("button", { name: "Switch terminal" }).textContent).toBe("");
  });

  it("opens the session details from the info button and returns focus to it on close", () => {
    renderHeader({ narrow: true });
    const info = screen.getByRole("button", { name: "Session details: folder, worktree, model" });

    fireEvent.click(info);
    const dialog = screen.getByRole("dialog", { name: "Session details" });
    expect(dialog).toHaveTextContent("fix-tax-rounding");
    fireEvent.click(dialog);

    expect(info).toHaveFocus();
  });

  it("leaves the branch out of the details when the session has no live data", () => {
    renderHeader({ narrow: true, branch: "" });
    fireEvent.click(screen.getByRole("button", { name: /Session details/ }));

    expect(screen.queryByText("Branch")).not.toBeInTheDocument();
  });
});

describe("SessionHeader missing-folder chip", () => {
  it("shows an amber Worktree missing chip with a warning triangle on a wide screen", () => {
    renderHeader({ folderMissing: true });

    const chip = screen.getByText("Worktree missing");
    expect(chip.querySelector("svg")).not.toBeNull();
    expect(chip.className).toContain("chipMissing");
  });

  it("says Folder missing for a session in the project folder, on a phone too", () => {
    renderHeader({ folderMissing: true, worktree: null, narrow: true });

    const chip = screen.getByText("Folder missing");
    expect(chip.querySelector("svg")).not.toBeNull();
  });
});
