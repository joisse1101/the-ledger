import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MAX_MESSAGE_BYTES } from "./MessageBox";
import { SessionDock } from "./SessionDock";

const COMMANDS = ["compact", "cost", "clear", "help"];

function renderDock(overrides: Partial<Parameters<typeof SessionDock>[0]> = {}) {
  const props = {
    state: "idle" as const,
    permissionMode: "default",
    slashCommands: COMMANDS,
    usable: true,
    narrow: false,
    onSend: vi.fn(() => true),
    onEnd: vi.fn(),
    onSetMode: vi.fn(),
    endedBar: <div data-testid="ended-bar">Resume bar</div>,
    ...overrides,
  };
  render(<SessionDock {...props} />);
  return props;
}

const box = () => screen.getByRole("textbox", { name: "Message Claude" });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });

describe("the message box", () => {
  it("sends the text as the next message and clears the box", () => {
    const { onSend } = renderDock();

    type("fix the failing test");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSend).toHaveBeenCalledWith("fix the failing test");
    expect(box()).toHaveValue("");
  });

  it("sends on Enter and breaks the line on Shift+Enter", () => {
    const { onSend } = renderDock();
    type("hello");

    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "Enter" });

    expect(onSend).toHaveBeenCalledWith("hello");
  });

  it("keeps the draft when the message could not be sent", () => {
    renderDock({ onSend: vi.fn(() => false) });
    type("hello");

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(box()).toHaveValue("hello");
  });

  it("refuses a message over 100 KB with a size message and sends nothing", () => {
    const { onSend } = renderDock();
    type("x".repeat(MAX_MESSAGE_BYTES + 1));

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(screen.getByRole("alert")).toHaveTextContent("larger than 100 KB");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("counts bytes, not characters", () => {
    const { onSend } = renderDock();
    // 3 bytes each in UTF-8: well under the cap in characters, over it in bytes.
    type("€".repeat(Math.ceil(MAX_MESSAGE_BYTES / 3) + 1));

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSend).not.toHaveBeenCalled();
  });

  it("accepts a message of exactly 100 KB", () => {
    const { onSend } = renderDock();
    type("x".repeat(MAX_MESSAGE_BYTES));

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("is replaced by the ended bar, not disabled, when the session has ended", () => {
    renderDock({ state: "exited", usable: false });

    expect(screen.getByTestId("ended-bar")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Message Claude" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Permissions:/ })).not.toBeInTheDocument();
  });

  it("shows no ended bar while the session lives", () => {
    renderDock({ state: "idle" });

    expect(screen.queryByTestId("ended-bar")).not.toBeInTheDocument();
  });

  it("says Ended for an exited session", () => {
    renderDock({ state: "exited", usable: false });
    expect(screen.getByRole("status")).toHaveTextContent("Ended");
  });

  it("says Crashed, with the warning triangle on a phone, when the session crashed", () => {
    renderDock({ state: "exited", usable: false, crashed: true, narrow: true });

    expect(screen.getByRole("status")).toHaveTextContent("Crashed");
    expect(screen.getByRole("status").querySelector('[data-shape="triangle"]')).not.toBeNull();
  });

  it("keeps Send disabled while the box is empty", () => {
    renderDock();

    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });
});

describe("the slash list", () => {
  const listed = () => within(screen.getByRole("group", { name: "Commands" })).getAllByRole("button").map((b) => b.textContent);

  it("lists the session's commands when the draft is a slash", () => {
    renderDock();

    type("/");

    expect(listed()).toEqual(["/compact", "/cost", "/clear", "/help"]);
  });

  it("narrows as the user types", () => {
    renderDock();

    type("/co");

    expect(listed()).toEqual(["/compact", "/cost"]);
  });

  it("puts the chosen command in the box and closes the list", () => {
    renderDock();
    type("/co");

    fireEvent.click(screen.getByRole("button", { name: "/compact" }));

    expect(box()).toHaveValue("/compact ");
    expect(screen.queryByRole("group", { name: "Commands" })).not.toBeInTheDocument();
  });

  it("does not offer a command the session does not report", () => {
    renderDock();

    type("/model");

    expect(screen.queryByRole("button", { name: "/model" })).not.toBeInTheDocument();
    expect(screen.getByText("No command starts with that.")).toBeInTheDocument();
  });

  it("accepts commands reported with their slash", () => {
    renderDock({ slashCommands: ["/review"] });

    type("/re");

    expect(listed()).toEqual(["/review"]);
  });

  it("stays closed for text that does not start with a slash", () => {
    renderDock();

    type("run /co");

    expect(screen.queryByRole("group", { name: "Commands" })).not.toBeInTheDocument();
  });

  it("has a / Commands chip on a narrow screen that types the slash", () => {
    renderDock({ narrow: true });

    fireEvent.click(screen.getByRole("button", { name: "/ Commands" }));

    expect(box()).toHaveValue("/");
    expect(screen.getByRole("group", { name: "Commands" })).toBeInTheDocument();
  });

  it("fills the box from a quick reply chip and does not send", () => {
    const { onSend } = renderDock({ narrow: true });

    expect(screen.getByRole("group", { name: "Quick replies" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Summarize" }));

    expect(box()).toHaveValue("Summarize");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("offers Continue, Summarize, Run the tests and / Commands in order", () => {
    renderDock({ narrow: true });

    const chips = within(screen.getByRole("group", { name: "Quick replies" })).getAllByRole("button");

    expect(chips.map((chip) => chip.textContent)).toEqual(["Continue", "Summarize", "Run the tests", "/ Commands"]);
  });

  it("hides the quick replies when the session has ended", () => {
    renderDock({ narrow: true, state: "exited", usable: false });

    expect(screen.queryByRole("group", { name: "Quick replies" })).not.toBeInTheDocument();
  });

  it("shows a status dot beside the state on a narrow screen", () => {
    renderDock({ narrow: true, state: "busy" });

    expect(screen.getByRole("status").querySelector('[data-shape="spinner"]')).not.toBeNull();
  });

  it("shows no status dot beside the state on a wide screen", () => {
    renderDock({ narrow: false, state: "busy" });

    expect(screen.getByRole("status").querySelector("[data-shape]")).toBeNull();
  });

  it("shows the quick replies on a wide screen while the session is idle", () => {
    renderDock({ narrow: false, state: "idle" });

    expect(screen.getByRole("group", { name: "Quick replies" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "/ Commands" })).toBeInTheDocument();
  });

  it("hides the quick replies while the session is working", () => {
    renderDock({ state: "busy" });

    expect(screen.queryByRole("group", { name: "Quick replies" })).not.toBeInTheDocument();
  });

  it("hides the quick replies before the first status frame", () => {
    renderDock({ state: null });

    expect(screen.queryByRole("group", { name: "Quick replies" })).not.toBeInTheDocument();
  });
});

describe("End session", () => {
  it.each(["idle", "busy"] as const)("shows while the session is %s and asks to end it", (state) => {
    const { onEnd } = renderDock({ state });

    fireEvent.click(screen.getByRole("button", { name: "End session" }));

    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("is absent once the session has exited", () => {
    renderDock({ state: "exited", usable: false });

    expect(screen.queryByRole("button", { name: "End session" })).not.toBeInTheDocument();
  });

  it("has no Stop button, even while Claude works", () => {
    renderDock({ state: "busy" });

    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  });
});

describe("the mode picker", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: /^Permissions:/ }));

  it("names the current mode on its button", () => {
    renderDock({ permissionMode: "acceptEdits" });

    expect(screen.getByRole("button", { name: "Permissions: Accept edits. Change" })).toBeInTheDocument();
  });

  const offered = () =>
    within(screen.getByRole("dialog"))
      .getAllByRole("radio")
      .map((radio) => radio.closest("label")?.querySelector("b")?.textContent);

  it("offers three modes away from the PC, without Ask nothing", () => {
    renderDock();

    open();

    expect(offered()).toEqual(["Ask each time", "Accept edits", "Plan only"]);
  });

  it("adds Ask nothing on the PC and sends it when picked", () => {
    const { onSetMode } = renderDock({ onPc: true });
    open();

    expect(offered()).toEqual(["Ask each time", "Accept edits", "Plan only", "Ask nothing"]);
    fireEvent.click(screen.getByRole("radio", { name: /Ask nothing/ }));

    expect(onSetMode).toHaveBeenCalledWith("bypassPermissions");
  });

  it("names a session already in Ask nothing on a device that cannot pick it", () => {
    renderDock({ permissionMode: "bypassPermissions" });

    expect(screen.getByRole("button", { name: "Permissions: Ask nothing. Change" })).toBeInTheDocument();
  });

  it("sends the chosen mode and closes", () => {
    const { onSetMode } = renderDock();
    open();

    fireEvent.click(screen.getByRole("radio", { name: /Accept edits/ }));

    expect(onSetMode).toHaveBeenCalledWith("acceptEdits");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("checks the session's current mode", () => {
    renderDock({ permissionMode: "plan" });
    open();

    expect(screen.getByRole("radio", { name: /Plan only/ })).toBeChecked();
  });

  it("is disabled when the session is not usable", () => {
    renderDock({ usable: false });

    expect(screen.getByRole("button", { name: /^Permissions:/ })).toBeDisabled();
  });
});
