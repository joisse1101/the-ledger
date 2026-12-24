import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActionsMenu, menuPosition, type MenuItem } from "./ActionsMenu";

function setup(extra: Partial<MenuItem> = {}) {
  const open = vi.fn();
  const flag = vi.fn();
  const copy = vi.fn();
  const items: MenuItem[] = [
    { id: "open", label: "Open session", hint: "Shows its messages.", onSelect: open },
    { id: "flag", label: "Flag", hint: "Next: choose.", onSelect: flag, ...extra },
    { id: "copy", label: "Copy resume command", hint: "Paste it.", keepOpen: true, onSelect: copy },
  ];
  const onRow = vi.fn();
  render(
    <div onClick={onRow}>
      <ActionsMenu label="More actions for One" items={items} />
      <ActionsMenu label="More actions for Two" items={items} />
      <button type="button">elsewhere</button>
    </div>,
  );
  const button = screen.getByRole("button", { name: "More actions for One" });
  return { button, open, flag, copy, onRow };
}

const item = (name: string) => screen.getByRole("menuitem", { name });
const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });

describe("ActionsMenu", () => {
  it("opens from its button with the first item focused, and runs nothing by opening", () => {
    const { button, open, onRow } = setup();
    expect(button).toHaveAttribute("aria-haspopup", "menu");
    expect(button).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(button);

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu", { name: "More actions for One" })).toBeInTheDocument();
    expect(item("Open session")).toHaveFocus();
    expect(open).not.toHaveBeenCalled();
    expect(onRow).not.toHaveBeenCalled();
  });

  it("moves with the arrow keys, Home and End, wrapping", () => {
    const { button } = setup();
    fireEvent.click(button);

    press("ArrowDown");
    expect(item("Flag")).toHaveFocus();
    press("ArrowUp");
    press("ArrowUp");
    expect(item("Copy resume command")).toHaveFocus();
    press("Home");
    expect(item("Open session")).toHaveFocus();
    press("End");
    expect(item("Copy resume command")).toHaveFocus();
    press("ArrowDown");
    expect(item("Open session")).toHaveFocus();
  });

  it("opens with Arrow up on the last item", () => {
    const { button } = setup();
    button.focus();
    press("ArrowUp");
    expect(item("Copy resume command")).toHaveFocus();
  });

  it("chooses with Enter, closes and gives the button the focus before the action runs", () => {
    const { button, flag } = setup();
    flag.mockImplementation(() => expect(button).toHaveFocus());
    fireEvent.click(button);
    press("ArrowDown");
    // A native button turns Enter into a click.
    fireEvent.click(document.activeElement as Element);

    expect(flag).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("closes on Escape with the focus on its button, and keeps the key from the page", () => {
    const { button } = setup();
    fireEvent.click(button);
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    fireEvent(document.activeElement as Element, event);

    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
    expect(event.defaultPrevented).toBe(true);
  });

  it("closes on Tab and leaves the browser to move on", () => {
    const { button } = setup();
    fireEvent.click(button);
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    fireEvent(document.activeElement as Element, event);

    expect(screen.queryByRole("menu")).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  it("closes on a press outside", () => {
    const { button } = setup();
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("has only one menu open at a time", () => {
    const { button } = setup();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "More actions for Two" }));

    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(screen.getByRole("menu")).toHaveAccessibleName("More actions for Two");
  });

  it("keeps an off item focusable, shows its reason and does nothing when chosen", () => {
    const { button, flag } = setup({ off: "Answer the question first." });
    fireEvent.click(button);
    press("ArrowDown");
    const off = item("Flag");
    expect(off).toHaveFocus();
    expect(off).toHaveAttribute("aria-disabled", "true");
    expect(off).toBeEnabled();
    expect(off).toHaveAccessibleDescription("Answer the question first.");

    fireEvent.click(off);

    expect(flag).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("stays open for an item that reports in the menu", () => {
    const { button, copy } = setup();
    fireEvent.click(button);
    fireEvent.click(item("Copy resume command"));
    expect(copy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

describe("menuPosition", () => {
  const view = { width: 1000, height: 600 };
  const panel = { width: 300, height: 200 };

  it("opens below, right-aligned to the button, when there is room", () => {
    expect(menuPosition({ top: 100, bottom: 130, right: 900 }, panel, view)).toEqual({ left: 600, top: 130, maxHeight: 462 });
  });

  it("opens above near the bottom edge", () => {
    expect(menuPosition({ top: 540, bottom: 570, right: 900 }, panel, view)).toEqual({ left: 600, bottom: 60, maxHeight: 532 });
  });

  it("stays in the window and no taller than the larger side", () => {
    expect(menuPosition({ top: 80, bottom: 110, right: 100 }, { width: 300, height: 900 }, view)).toEqual({
      left: 8,
      top: 110,
      maxHeight: 482,
    });
  });
});
