import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { ContinuePrompt, FollowUpKind, FollowUpStatus, SameSession } from "../../api/types";
import { ContinueDialog } from "./ContinueDialog";

const SAME: SameSession = { session_id: "mock-1", title: "Release lib", folder: "C:\\work\\alpha", state: "available" };
const PROMPT = "Continue the work in handover-mock.md.\nRead that note first. (Ledger follow-up FU-14)";
const ANSWER: ContinuePrompt = {
  prompt: PROMPT, reason: "", file: "handover-mock.md", folder: "C:\\work\\alpha", folder_exists: true, same_session: SAME,
};
const COMMAND = 'cd "C:\\work\\alpha"\nclaude --resume mock-1';
const CLOSES = "This follow-up closes by itself when that session starts.";

let writeText: ReturnType<typeof vi.fn>;

function stubApi(answer: Partial<ContinuePrompt> = {}, status = 200) {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, method: init?.method ?? "GET" });
      const body = status === 200 ? { ...ANSWER, ...answer } : { detail: "This follow-up is Done." };
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

function Opener({ kind, status }: { kind: FollowUpKind; status: FollowUpStatus }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Continue
      </button>
      {open && (
        <ContinueDialog followUp={{ id: 14, title: "Backup retries", kind, status, project: "alpha" }} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

async function open(kind: FollowUpKind = "handover", status: FollowUpStatus = "waiting") {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Opener kind={kind} status={status} />
    </QueryClientProvider>,
  );
  const opener = screen.getByRole("button", { name: "Continue" });
  opener.focus();
  fireEvent.click(opener);
  await waitFor(() => expect(screen.queryByText("Preparing the prompt…")).toBeNull());
  return { opener, dialog: screen.getByRole("dialog") };
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const sameRadio = () => screen.getByRole("radio", { name: /In the same session/ });

beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute("open");
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("opening", () => {
  it("asks for the prompt once and names the follow-up", async () => {
    const calls = stubApi();
    const { dialog } = await open();
    expect(screen.getByRole("heading", { name: "Continue: Backup retries" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Handover · alpha · follow-up FU-14");
    expect(dialog).toHaveTextContent("Start it in C:\\work\\alpha");
    expect(dialog).toHaveTextContent("Next: paste it into a new Claude Code session.");
    expect(dialog).not.toHaveTextContent("proposed");
    fireEvent.click(sameRadio());
    expect(calls).toEqual([{ url: "/api/follow-ups/14/prompt", method: "POST" }]);
  });

  it("puts the focus on the chosen way once the prompt is there", async () => {
    stubApi();
    await open();
    expect(screen.getByRole("radio", { name: /In a new session/ })).toHaveFocus();
  });

  it("gives the focus back to the button on Cancel", async () => {
    stubApi();
    const { opener } = await open();
    press("Cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("says why the server refused", async () => {
    stubApi({}, 409);
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("This follow-up is Done.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("copying", () => {
  it.each<[FollowUpKind, FollowUpStatus, string, string]>([
    ["handover", "waiting", CLOSES, CLOSES],
    ["fix-later", "waiting", "It becomes Picked up. Press Mark done when the fix is finished.", "It stays Waiting until you press Mark done when the fix is finished."],
    ["fix-later", "picked-up", "It stays Picked up. Press Mark done when the fix is finished.", "It stays Picked up. Press Mark done when the fix is finished."],
    ["bookmark", "waiting", "The bookmark stays Waiting until you press Mark done.", "The bookmark stays Waiting until you press Mark done."],
  ])("of a %s that is %s says what comes next, for both ways", async (kind, status, newLine, sameLine) => {
    stubApi();
    await open(kind, status);
    press("Copy prompt");
    const line = await screen.findByText(`Prompt copied for Backup retries. Paste it into a new Claude Code session. ${newLine}`);
    await waitFor(() => expect(line.closest("p")).toHaveFocus());
    expect(writeText).toHaveBeenLastCalledWith(PROMPT);
    press("Back to Follow-ups");

    press("Continue");
    fireEvent.click(await screen.findByRole("radio", { name: /In the same session/ }));
    press("Copy resume command");
    expect(await screen.findByText(`Command copied. Paste it in a terminal to carry on with Backup retries. ${sameLine}`)).toBeInTheDocument();
    expect(writeText).toHaveBeenLastCalledWith(COMMAND);
  });

  it("shows and copies a prompt with linked issues whole, line breaks and links included", async () => {
    const prompt = [
      "Fix: Keyboard focus is invisible on dark surfaces.",
      "Linked issues:",
      "- GitHub alice/ui-library #12: https://github.com/alice/ui-library/issues/12",
      "- GitLab gitlab.example.com/bob/mock-api #7: https://gitlab.example.com/bob/mock-api/-/issues/7",
      "Read followup-mock-fu14.md first. (Ledger follow-up FU-14)",
    ].join("\n");
    stubApi({ prompt, file: "followup-mock-fu14.md" });
    const { dialog } = await open("fix-later");
    expect(dialog.querySelector("pre")!.textContent).toBe(prompt);
    press("Copy prompt");
    await screen.findByRole("button", { name: "Copy again" });
    expect(writeText).toHaveBeenCalledWith(prompt);
    expect(dialog.querySelector("pre")!.textContent).toBe(prompt);
  });

  it("can copy again, and Back to Follow-ups returns the focus", async () => {
    stubApi();
    const { opener, dialog } = await open();
    press("Copy prompt");
    await screen.findByRole("button", { name: "Copy again" });
    press("Copy again");
    expect(await screen.findByText("Copied again.")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(dialog).toHaveTextContent(PROMPT.split("\n")[0]);
    press("Back to Follow-ups");
    expect(opener).toHaveFocus();
  });

  it("says when the browser refuses, and leaves the text to select", async () => {
    stubApi();
    writeText.mockRejectedValue(new Error("no clipboard"));
    const { dialog } = await open();
    press("Copy prompt");
    expect(await screen.findByRole("alert")).toHaveTextContent("The browser refused the clipboard. Select the text and copy it by hand.");
    expect(dialog.querySelector("pre")).toHaveTextContent("Read that note first.");
    expect(screen.queryByRole("button", { name: "Copy again" })).toBeNull();
  });

  it("describes its buttons with the design's words", async () => {
    stubApi();
    await open();
    expect(screen.getByRole("button", { name: "Copy prompt" })).toHaveAccessibleDescription(
      "Copies the prompt above. Next, paste it into a new Claude Code session.",
    );
    fireEvent.click(sameRadio());
    expect(screen.getByRole("button", { name: "Copy resume command" })).toHaveAccessibleDescription(
      "Copies a command that reopens Release lib. Next, paste it in a terminal.",
    );
  });
});

describe("the same session", () => {
  it("offers no command while it is still open", async () => {
    stubApi({ same_session: { ...SAME, state: "open" } });
    const { dialog } = await open();
    fireEvent.click(sameRadio());
    expect(dialog).toHaveTextContent("Still open in your terminal. Carry on there.");
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it.each<[ContinuePrompt["same_session"], string]>([
    [{ ...SAME, state: "deleted" }, "Off: the original session was deleted."],
    [null, "Off: there is no session to reopen."],
  ])("is off with a reason when the session is %o", async (same_session, reason) => {
    stubApi({ same_session });
    await open();
    expect(sameRadio()).toBeDisabled();
    expect(sameRadio().closest("label")).toHaveTextContent(reason);
    expect(screen.getByRole("button", { name: "Copy prompt" })).toBeInTheDocument();
  });

  it("is off when the folder is gone, and the new session gives the note's full path", async () => {
    const prompt = "Continue the work in C:\\Users\\testuser\\memory\\handover-mock.md.\nRead that note first. (Ledger follow-up FU-14)";
    stubApi({ prompt, folder_exists: false, same_session: { ...SAME, state: "folder-gone" } });
    const { dialog } = await open();
    expect(sameRadio()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Same session is off: the folder it started in no longer exists. A new session still works, because the note is kept.",
    );
    expect(dialog).toHaveTextContent("C:\\Users\\testuser\\memory\\handover-mock.md");
    expect(dialog).toHaveTextContent("Start it in any folder of the project; the prompt has the note’s full path.");
    press("Copy prompt");
    expect(
      await screen.findByText(`Prompt copied. Paste it into a new Claude Code session in any folder of the project. ${CLOSES}`),
    ).toBeInTheDocument();
  });
});

describe("without a prompt or a file", () => {
  it("shows the reason and still offers the same session", async () => {
    stubApi({ prompt: null, reason: "No handover file was saved", file: "" });
    const { dialog } = await open();
    expect(sameRadio()).toBeChecked();
    press("Copy resume command");
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(COMMAND));
    expect(dialog).toBeInTheDocument();
  });

  it("shows the reason on the new session", async () => {
    stubApi({ prompt: null, reason: "No handover file was saved", file: "" });
    await open();
    fireEvent.click(screen.getByRole("radio", { name: /In a new session/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("No handover file was saved");
    expect(screen.queryByRole("button", { name: "Copy prompt" })).toBeNull();
  });

  it("says when the note could not be saved to the project", async () => {
    stubApi({ file: "" });
    const { dialog } = await open("fix-later");
    expect(dialog).toHaveTextContent("The note could not be saved to the project. The prompt holds it.");
  });
});

describe("the drawn details", () => {
  const hasIcon = (words: RegExp) => expect(screen.getByText(words).closest("p")!.querySelector("svg")).not.toBeNull();

  it("draws Cancel as the quiet button", async () => {
    stubApi();
    await open();
    expect(screen.getByRole("button", { name: "Cancel" }).className).toMatch(/quiet/);
  });

  it("keeps the line about any folder once the prompt is copied", async () => {
    stubApi({ folder_exists: false, same_session: { ...SAME, state: "folder-gone" } });
    const { dialog } = await open();
    hasIcon(/^Same session is off:$/);
    press("Copy prompt");
    await screen.findByRole("button", { name: "Copy again" });
    expect(dialog).toHaveTextContent("Start it in any folder of the project; the prompt has the note’s full path.");
    hasIcon(/Prompt copied/);
  });

  it("marks the still open line with an icon", async () => {
    stubApi({ same_session: { ...SAME, state: "open" } });
    await open();
    fireEvent.click(sameRadio());
    hasIcon(/Still open in your terminal/);
  });

  it("hides the tooltip that would cover the refused clipboard message", async () => {
    stubApi();
    writeText.mockRejectedValue(new Error("no clipboard"));
    await open();
    const tip = () => screen.getByText("Copies the prompt above. Next, paste it into a new Claude Code session.");
    expect(tip().className).not.toMatch(/hidden/);
    press("Copy prompt");
    await screen.findByRole("alert");
    expect(tip().className).toMatch(/hidden/);
  });

  it("moves the focus to the title when Try again leads to a new step", async () => {
    stubApi({}, 409);
    await open();
    press("Try again");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Continue: Backup retries" })).toHaveFocus());
  });
});

describe("as a sheet on a narrow screen", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  it("opens, closes with the header's close control and gives the focus back", async () => {
    stubApi();
    const { opener } = await open();
    expect(screen.getByRole("radio", { name: /In a new session/ })).toHaveFocus();
    press("Close dialog");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe("a refused clipboard", () => {
  it("gives the warning the focus, each time", async () => {
    stubApi();
    await open();
    writeText.mockRejectedValue(new Error("no"));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      screen.getByRole("button", { name: "Copy prompt" }).focus();
      press("Copy prompt");
      await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
    }
  });
});
