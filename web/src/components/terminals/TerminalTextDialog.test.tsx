import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { TerminalTextDialog } from "./TerminalTextDialog";

const FIELD = "Type or paste as much as you need.";

/** A parent owning `open` and a button that opens the dialog, as the terminal page does. */
function Harness({ onSend }: { onSend: (data: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <TerminalTextDialog open={open} onSend={onSend} onClose={() => setOpen(false)} />
    </>
  );
}

function setup() {
  const onSend = vi.fn();
  const view = render(<Harness onSend={onSend} />);
  const dialog = view.container.querySelector("dialog") as HTMLDialogElement;
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  fireEvent.click(opener);
  return { onSend, dialog, opener };
}

const type = (value: string) => fireEvent.change(screen.getByLabelText(FIELD), { target: { value } });

describe("TerminalTextDialog", () => {
  it("is a modal dialog named by its title", () => {
    const { dialog } = setup();

    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("dialog", { name: "Send text to the terminal" })).toBe(dialog);
  });

  it("is closed until opened", () => {
    const view = render(<TerminalTextDialog open={false} onSend={vi.fn()} onClose={vi.fn()} />);

    expect((view.container.querySelector("dialog") as HTMLDialogElement).open).toBe(false);
  });

  it("focuses the text box when it opens", () => {
    setup();

    expect(screen.getByLabelText(FIELD)).toHaveFocus();
  });

  it("offers Cancel, Insert and Send in that order", () => {
    const { dialog } = setup();

    const names = Array.from(dialog.querySelectorAll("button")).map((button) => button.textContent);

    expect(names).toEqual(["Cancel", "Insert", "Send"]);
  });

  it("sends the text and then Enter as two separate frames", () => {
    const { onSend } = setup();
    type("fix the tests");

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onSend.mock.calls).toEqual([["fix the tests"], ["\r"]]);
  });

  it("sends Enter alone when Send is pressed with no text", () => {
    const { onSend } = setup();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onSend.mock.calls).toEqual([["\r"]]);
  });

  it("closes after Send", () => {
    const { dialog } = setup();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(dialog.open).toBe(false);
  });

  it("Insert sends the text without Enter", () => {
    const { onSend } = setup();
    type("src/");

    fireEvent.click(screen.getByRole("button", { name: "Insert" }));

    expect(onSend.mock.calls).toEqual([["src/"]]);
  });

  it("Insert sends nothing when the text is empty", () => {
    const { onSend } = setup();

    fireEvent.click(screen.getByRole("button", { name: "Insert" }));

    expect(onSend).not.toHaveBeenCalled();
  });

  it("closes after Insert with empty text", () => {
    const { dialog } = setup();

    fireEvent.click(screen.getByRole("button", { name: "Insert" }));

    expect(dialog.open).toBe(false);
  });

  it("explains Insert in a tooltip", () => {
    setup();

    expect(screen.getByRole("button", { name: "Insert" })).toHaveAttribute(
      "title",
      "Type the text without pressing Enter",
    );
  });

  it("sends only the final text once when the user edits before sending", () => {
    const { onSend } = setup();
    type("tesst");
    type("test");

    fireEvent.click(screen.getByRole("button", { name: "Insert" }));

    expect(onSend.mock.calls).toEqual([["test"]]);
  });

  it("empties the text box after Send", () => {
    const { opener } = setup();
    type("ls");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    fireEvent.click(opener);

    expect(screen.getByLabelText(FIELD)).toHaveValue("");
  });

  it("empties the text box after Insert", () => {
    const { opener } = setup();
    type("ls");
    fireEvent.click(screen.getByRole("button", { name: "Insert" }));

    fireEvent.click(opener);

    expect(screen.getByLabelText(FIELD)).toHaveValue("");
  });

  it("Cancel sends nothing and closes", () => {
    const { onSend, dialog } = setup();
    type("draft");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onSend).not.toHaveBeenCalled();
    expect(dialog.open).toBe(false);
  });

  it("keeps the draft after Cancel", () => {
    const { opener } = setup();
    type("draft");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(opener);

    expect(screen.getByLabelText(FIELD)).toHaveValue("draft");
  });

  it("Escape closes without sending", () => {
    const { onSend, dialog } = setup();
    type("draft");

    fireEvent(dialog, new Event("cancel", { cancelable: true }));

    expect(onSend).not.toHaveBeenCalled();
    expect(dialog.open).toBe(false);
  });

  it("closes on a click on the backdrop", () => {
    const { dialog } = setup();

    fireEvent.click(dialog);

    expect(dialog.open).toBe(false);
  });

  it("returns focus to the button that opened it", () => {
    const { opener } = setup();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(opener).toHaveFocus();
  });

  it("does not send when Enter is pressed in the text box", () => {
    const { onSend } = setup();

    fireEvent.keyDown(screen.getByLabelText(FIELD), { key: "Enter" });

    expect(onSend).not.toHaveBeenCalled();
  });
});
