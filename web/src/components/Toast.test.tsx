import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toast } from "./Toast";

describe("Toast", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("announces its message and closes itself after five seconds", () => {
    const onClose = vi.fn();
    render(<Toast message="Flagged 07:50." onClose={onClose} />);
    expect(screen.getByRole("status")).toHaveTextContent("Flagged 07:50.");
    act(() => vi.advanceTimersByTime(4900));
    expect(onClose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("runs an action and closes", () => {
    const onClose = vi.fn();
    const onUndo = vi.fn();
    render(<Toast message="Removed." actions={[{ label: "Undo", onClick: onUndo }]} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
