import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COPIED_MS,
  CopyResumeButton,
  ResumeStatusLine,
  resumeCommandText,
  useCopyResume,
  type ResumeTarget,
} from "./CopyResumeCommand";

const FOLDER = "C:\\Users\\jdoe\\Repos\\the-ledger";
const target = { sessionId: "mock-session-1", folder: FOLDER, folderExists: true };

let writeText: ReturnType<typeof vi.fn>;

function CopyResumeCommand({ target }: { target: ResumeTarget }) {
  const resume = useCopyResume(target);
  return (
    <>
      <CopyResumeButton resume={resume} />
      <ResumeStatusLine resume={resume} />
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
});

async function press() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Copy resume command|Copied/ }));
  });
}

describe("CopyResumeCommand", () => {
  it("copies the cd line then the resume line", async () => {
    render(<CopyResumeCommand target={target} />);

    await press();

    expect(writeText).toHaveBeenCalledWith(`cd "${FOLDER}"\nclaude --resume mock-session-1`);
    expect(resumeCommandText(FOLDER, "mock-session-1").split("\n")).toHaveLength(2);
  });

  it("reads Copied with the status message, then reverts after about two seconds", async () => {
    render(<CopyResumeCommand target={target} />);

    await press();
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Resume command copied. Paste it in a terminal.");

    act(() => {
      vi.advanceTimersByTime(COPIED_MS);
    });
    expect(screen.getByRole("button", { name: "Copy resume command" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps the status line in the page when it is empty", () => {
    render(<CopyResumeCommand target={target} />);

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("is disabled with Folder no longer exists when the folder is gone, and copies nothing", async () => {
    render(<CopyResumeCommand target={{ ...target, folderExists: false }} />);

    const button = screen.getByRole("button", { name: "Copy resume command" });
    expect(button).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Folder no longer exists");
    await act(async () => {
      fireEvent.click(button);
    });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("is disabled when the folder is unknown", () => {
    render(<CopyResumeCommand target={{ ...target, folder: "" }} />);

    expect(screen.getByRole("button", { name: "Copy resume command" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Folder no longer exists");
  });

  it("shows no toast after a copy", async () => {
    render(<CopyResumeCommand target={target} />);

    await press();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector(".toast, .toaster")).toBeNull();
  });

  it("says so, and does not read Copied, when the clipboard write fails", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    render(<CopyResumeCommand target={target} />);

    await press();

    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Could not copy the command");
  });
});
