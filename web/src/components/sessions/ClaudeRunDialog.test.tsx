import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CLAUDE_ACTION_TEXT, ClaudeRunDialog, formatTokens, type ClaudeRunDialogProps } from "./ClaudeRunDialog";

function show(over: Partial<ClaudeRunDialogProps> = {}) {
  const handlers = { onConfirm: vi.fn(), onRetryEstimate: vi.fn(), onCancel: vi.fn() };
  render(
    <ClaudeRunDialog
      open
      title={CLAUDE_ACTION_TEXT.handover.title}
      confirmLabel={CLAUDE_ACTION_TEXT.handover.confirmLabel}
      phase="confirm"
      modelName="Claude Sonnet"
      inputTokens={14200}
      replyCapTokens={2000}
      inputKind={CLAUDE_ACTION_TEXT.handover.inputKind}
      {...handlers}
      {...over}
    />,
  );
  return handlers;
}

describe("ClaudeRunDialog", () => {
  it("formats tokens with a thousands separator", () => {
    expect(formatTokens(14200)).toBe("14,200");
    expect(formatTokens(300)).toBe("300");
  });

  it("confirms with the warning, the model, both token counts and the About line", () => {
    show();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Write a handover with Claude Sonnet?");
    expect(dialog).toHaveTextContent("Sends about 14,200 tokens of transcript and replies with up to about 2,000. Model: Claude Sonnet.");
    expect(dialog).toHaveTextContent("This counts against your Claude plan.");
    expect(dialog.querySelector("svg")).not.toBeNull();
    expect(dialog).toHaveTextContent("About means characters divided by 4, worked out from the same prompt without calling Claude.");
    expect(dialog).not.toHaveTextContent("$");
    expect(screen.getByRole("button", { name: "Write it" })).toBeEnabled();
  });

  it("words the Summarise estimate as new transcript lines and the last summary", () => {
    show({
      title: CLAUDE_ACTION_TEXT.summarise.title,
      confirmLabel: "Summarise",
      modelName: "Claude Haiku",
      inputTokens: 6800,
      replyCapTokens: 300,
      inputKind: CLAUDE_ACTION_TEXT.summarise.inputKind,
    });
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Sends about 6,800 tokens of new transcript lines and the last summary and replies with up to about 300. Model: Claude Haiku.",
    );
    expect(screen.getByRole("button", { name: "Summarise" })).toBeEnabled();
  });

  it("shows the optional extra line after the warning", () => {
    show({ extra: "It also creates a follow-up to track resuming." });
    expect(screen.getByRole("dialog")).toHaveTextContent("This counts against your Claude plan. It also creates a follow-up");
  });

  it("while estimating says so and keeps the confirm button off, with Cancel available", () => {
    const { onConfirm, onCancel } = show({ phase: "estimating", inputTokens: undefined, replyCapTokens: undefined });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Working out the estimate…");
    expect(dialog).toHaveTextContent("Nothing has been sent to Claude.");
    expect(screen.getByRole("button", { name: "Write it" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("when the estimate failed says nothing was sent and Retry asks for the estimate again", () => {
    const { onConfirm, onRetryEstimate } = show({ phase: "failed" });
    expect(screen.getByRole("alert")).toHaveTextContent("The estimate could not be worked out. Nothing was sent to Claude.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryEstimate).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("Cancel runs nothing: it only calls onCancel", () => {
    const { onConfirm, onRetryEstimate, onCancel } = show();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onRetryEstimate).not.toHaveBeenCalled();
  });

  it("Write it confirms once", () => {
    const { onConfirm } = show();
    fireEvent.click(screen.getByRole("button", { name: "Write it" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("a run that could not start shows the reason and the button becomes Retry for the run", () => {
    const { onConfirm } = show({ error: "A turn is running. Wait until it ends." });
    expect(screen.getByRole("alert")).toHaveTextContent("A turn is running. Wait until it ends.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
