import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DisplayEntry } from "../../lib/conversation";
import { ConversationEntry } from "./ConversationEntry";
import { MessageBox } from "./MessageBox";

const failed: DisplayEntry = {
  type: "text", key: "local:1", role: "user", time: "10:02", text: "Yes, commit them with a clear message.",
  messageId: "m1-abc", delivery: "failed",
};

function box(onSend: (text: string) => boolean) {
  return <MessageBox disabled={false} showQuickReplies={false} commands={[]} onSend={onSend} />;
}

describe("the draft and a failed message", () => {
  it("keeps a half-typed draft while an earlier message shows as not sent", () => {
    render(
      <>
        <ConversationEntry entry={failed} online={false} />
        {box(() => true)}
      </>,
    );
    fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "Also run the lint" } });

    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));

    expect(screen.getByText("Not sent. The connection dropped.")).toBeInTheDocument();
    expect(screen.getByLabelText("Message Claude")).toHaveValue("Also run the lint");
  });

  it("keeps the draft when the send fails", () => {
    const onSend = vi.fn(() => false);
    render(box(onSend));
    fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "Hello" } });

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSend).toHaveBeenCalledWith("Hello");
    expect(screen.getByLabelText("Message Claude")).toHaveValue("Hello");
  });
});

describe("a not-sent message", () => {
  it("shows the reason, Try again and Copy text", () => {
    render(<ConversationEntry entry={{ ...failed, failure: "The session has ended." }} online />);

    expect(screen.getByRole("status")).toHaveTextContent("Not sent. The session has ended.");
    expect(screen.getByRole("status")).not.toHaveTextContent("The connection dropped.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Copy text" })).toBeEnabled();
  });

  it("says the connection dropped when the host gave no reason", () => {
    render(<ConversationEntry entry={failed} online />);

    expect(screen.getByRole("status")).toHaveTextContent("Not sent. The connection dropped.");
  });

  it("sends again by id with Try again, and disables it while offline", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ConversationEntry entry={failed} online={false} onRetry={onRetry} />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();

    rerender(<ConversationEntry entry={failed} online onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(onRetry).toHaveBeenCalledWith("m1-abc");
  });

  it("copies the text to the clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<ConversationEntry entry={failed} online />);

    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));

    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(failed.type === "text" ? failed.text : ""));
    expect(screen.queryByLabelText("Message text to copy")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("falls back to selectable text when the clipboard is unavailable", async () => {
    vi.stubGlobal("navigator", {});
    render(<ConversationEntry entry={failed} online />);

    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));

    expect(await screen.findByLabelText("Message text to copy")).toHaveValue("Yes, commit them with a clear message.");
    vi.unstubAllGlobals();
  });

  it("shows nothing extra for a sent or pending message", () => {
    render(<ConversationEntry entry={{ ...failed, delivery: "pending" }} online />);

    expect(screen.queryByText("Not sent. The connection dropped.")).toBeNull();
  });
});

describe("a fill request", () => {
  const filled = (id: number, text: string) => (
    <MessageBox disabled={false} showQuickReplies={false} commands={[]} onSend={() => true} fillRequest={{ id, text }} />
  );

  it("tells the page once it has taken a request, and not again on a rerender", () => {
    const handled = vi.fn();
    const box = (id: number) => (
      <MessageBox
        disabled={false}
        showQuickReplies={false}
        commands={[]}
        onSend={() => true}
        fillRequest={{ id, text: "About a.py: " }}
        onFillHandled={handled}
      />
    );
    const { rerender } = render(box(1));
    expect(handled).toHaveBeenCalledTimes(1);

    rerender(box(1));

    expect(handled).toHaveBeenCalledTimes(1);
  });

  it("replaces an empty draft with the text, focuses the box and puts the cursor at the end", () => {
    render(filled(1, "About a.py: "));

    const field = screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
    expect(field).toHaveValue("About a.py: ");
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(12);
    expect(field.selectionEnd).toBe(12);
  });

  it("replaces a draft that is only spaces", () => {
    const view = render(box(() => true));
    fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "  \n" } });

    view.rerender(filled(1, "About a.py: "));

    expect(screen.getByLabelText("Message Claude")).toHaveValue("About a.py: ");
  });

  it("adds the text on a new line under a draft", () => {
    const view = render(box(() => true));
    fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "Fix this" } });

    view.rerender(filled(1, "About a.py: "));

    expect(screen.getByLabelText("Message Claude")).toHaveValue("Fix this\nAbout a.py: ");
  });

  it("does not add the same request again on a rerender, but adds a new one", () => {
    const view = render(filled(1, "About a.py: "));
    view.rerender(filled(1, "About a.py: "));
    expect(screen.getByLabelText("Message Claude")).toHaveValue("About a.py: ");

    view.rerender(filled(2, "About b.py: "));

    expect(screen.getByLabelText("Message Claude")).toHaveValue("About a.py: \nAbout b.py: ");
  });
});
