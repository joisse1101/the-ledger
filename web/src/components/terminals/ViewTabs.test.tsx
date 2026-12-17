import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ViewTabs } from "./ViewTabs";

describe("ViewTabs keyboard", () => {
  it("gives only the selected tab a tab stop", () => {
    render(<ViewTabs view="split" wide count={0} onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: "Split" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("tabindex", "-1");
  });

  it("moves focus and selection with the arrow keys, wrapping at the ends", () => {
    const onChange = vi.fn();
    render(<ViewTabs view="chat" wide count={0} onChange={onChange} />);
    const chat = screen.getByRole("tab", { name: "Chat" });
    fireEvent.keyDown(chat, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("split");
    expect(screen.getByRole("tab", { name: "Split" })).toHaveFocus();
    fireEvent.keyDown(chat, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("changes");
  });

  it("jumps to the first and last tab with Home and End", () => {
    const onChange = vi.fn();
    render(<ViewTabs view="split" wide={false} count={0} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Chat" }), { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("changes");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Changes" }), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("chat");
  });
});
