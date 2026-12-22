import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { SessionMessage } from "../../api/types";
import { FlagIssueDialog } from "./FlagIssueDialog";

const MESSAGE: SessionMessage = {
  index: 7, entry_uuid: "u7", block_position: 0, role: "assistant", kind: "text", time: new Date(2026, 11, 15, 2, 52).toISOString(),
  text: "I wrapped the window start in a retry. When the window never opens, the retry catches the timeout.", truncated: false, flag: null,
};

const TARGETS = {
  targets: [
    { id: "t-alpha", label: "alpha", kind: "project", path: "C:\\work\\alpha", project_path: "C:\\work\\alpha" },
  ],
};

interface Api {
  flagStatus?: number;
  flagDetail?: string;
  targets?: typeof TARGETS.targets;
}

function stubApi(api: Api = {}) {
  const calls: { url: string; method: string; body: Record<string, unknown> | undefined }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url: input, method, body });
    const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (input === "/api/repo-targets") return respond(api.targets ? { targets: api.targets } : TARGETS);
    if (input === "/api/issues/draft") return respond({ title: "Startup helper hides the timeout", prompt: "Fix the hidden timeout", issue_body: "## What happens\nBody" });
    if (input.endsWith("/message-flags")) {
      if (api.flagStatus) return respond({ detail: api.flagDetail ?? "The issue could not be created. Check gh." }, api.flagStatus);
      const made = JSON.parse(String(init?.body ?? "{}")) as { ending?: string };
      const issue = made.ending === "issue" ? { id: 9, issue_url: "https://example.com/alpha/issues/99" } : null;
      return respond({ flag: { id: 1, session_id: "mock-1", message_index: 7, issue_id: issue?.id ?? null, issue_title: null }, issue }, 201);
    }
    return respond({});
  }));
  return calls;
}

function renderDialog(props: Partial<Parameters<typeof FlagIssueDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onShowIssues = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <FlagIssueDialog
        message={{ sessionId: "mock-1", sessionTitle: "Flaky widget startup test", message: MESSAGE }}
        onClose={onClose}
        onShowIssues={onShowIssues}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { onClose, onShowIssues };
}

const flagCalls = (calls: ReturnType<typeof stubApi>) => calls.filter((call) => call.url.endsWith("/message-flags"));

function typeNote(text = "The retry hides the timeout. A run where the window never opens looks green.") {
  fireEvent.change(screen.getByLabelText("What did you notice?"), { target: { value: text } });
}

async function choose(step: string) {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(step) }));
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Flag an issue dialog opened from a message", () => {
  it("shows the message as the evidence and the fields of the board", () => {
    stubApi();
    renderDialog();
    expect(screen.getByText("Flaky widget startup test")).toBeInTheDocument();
    expect(screen.getByText(/Assistant reply · 02:52/)).toBeInTheDocument();
    expect(screen.getByText(/I wrapped the window start in a retry/)).toBeInTheDocument();
    expect(screen.getByLabelText("What did you notice?")).toBeInTheDocument();
    // The Next step choice carries the tag's meaning, so there is no separate Tag selector.
    expect(screen.queryByText("Tag")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Issue found" })).not.toBeInTheDocument();
    expect(screen.getByText("Flaky widget startup test, message at 02:52")).toBeInTheDocument();
    for (const step of ["Copy a prompt", "Write an issue", "Just bookmark"]) {
      expect(screen.getByRole("radio", { name: new RegExp(step) })).toBeInTheDocument();
    }
  });

  it("keeps Save flag disabled, with its reason, until a step is chosen, then names the step", async () => {
    stubApi();
    renderDialog();
    const primary = screen.getByRole("button", { name: "Save flag" });
    expect(primary).toBeDisabled();
    expect(screen.getByText("Choose a next step first.")).toBeInTheDocument();

    // A bookmark may have no note; a prompt or an issue is drafted from the note, so it needs one.
    await choose("Just bookmark");
    expect(screen.getByRole("button", { name: "Save bookmark" })).toBeEnabled();
    await choose("Copy a prompt");
    expect(screen.getByRole("button", { name: "Copy prompt" })).toBeDisabled();
    expect(screen.getByText("Describe what you noticed first.")).toBeInTheDocument();
    typeNote();

    await choose("Copy a prompt");
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy prompt" })).toBeEnabled());
    await choose("Write an issue");
    await waitFor(() => expect(screen.getByRole("button", { name: "Create issue" })).toBeEnabled());
  });

  it("Just bookmark saves only the flag, makes no draft and no issue, and shows the done state", async () => {
    const calls = stubApi();
    const { onShowIssues } = renderDialog();
    typeNote("Remember this one");
    await choose("Just bookmark");
    fireEvent.click(screen.getByRole("button", { name: "Save bookmark" }));

    expect(await screen.findByText("Bookmark saved")).toBeInTheDocument();
    expect(flagCalls(calls)).toHaveLength(1);
    expect(flagCalls(calls)[0].body).toMatchObject({ index: 7, ending: "bookmark", note: "Remember this one" });
    expect(calls.some((call) => call.url === "/api/issues/draft")).toBe(false);
    expect(calls.some((call) => call.url === "/api/issues" && call.method === "POST")).toBe(false);
    expect(screen.getByText("Bookmark saved")).toBeInTheDocument();
    expect(screen.getByText("The message now shows a filled flag.")).toBeInTheDocument();
    // No issue exists, so there is nothing to show under Issues.
    expect(screen.queryByRole("button", { name: "Show in Issues" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(onShowIssues).not.toHaveBeenCalled();
  });

  it("shows the session status and the project, branch, role and time of the message", () => {
    stubApi();
    renderDialog({
      message: {
        sessionId: "mock-1", sessionTitle: "Flaky widget startup test", message: MESSAGE,
        origin: { project: "alpha", branch: "fix/widget-flake", status: "handed-over", status_label: "Handed over" },
      },
    });
    expect(screen.getByText("Handed over")).toBeInTheDocument();
    expect(screen.getByText("alpha · fix/widget-flake · Assistant reply · 02:52")).toBeInTheDocument();
  });

  it("Write an issue drafts with the message index, then creates through the flag route in the chosen repo", async () => {
    const calls = stubApi();
    renderDialog();
    typeNote();
    await choose("Write an issue");
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Startup helper hides the timeout"));
    expect(calls.find((call) => call.url === "/api/issues/draft")?.body).toMatchObject({ session_id: "mock-1", message_index: 7 });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Repo for the issue" })).toHaveValue("C:\\work\\alpha"));
    expect(screen.queryByLabelText("Body")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Create issue" }));
    expect(await screen.findByText("Issue #99 created in alpha")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show in Issues" })).toBeInTheDocument();
    expect(flagCalls(calls)[0].body).toMatchObject({
      index: 7, ending: "issue", target_id: "t-alpha", title: "Startup helper hides the timeout", body: "## What happens\nBody",
    });
    // The board draws a Title only in message mode, and a message flag has no tag to store.
    expect(flagCalls(calls)[0].body).not.toHaveProperty("tag");
  });

  it("Cancel keeps nothing", async () => {
    const calls = stubApi();
    const { onClose } = renderDialog();
    typeNote();
    await choose("Just bookmark");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(flagCalls(calls)).toHaveLength(0);
  });

  it("shows Tag to an existing issue instead only when the caller handles it", () => {
    stubApi();
    const onTagInstead = vi.fn();
    renderDialog({ onTagInstead });
    fireEvent.click(screen.getByRole("button", { name: "Tag to an existing issue instead" }));
    expect(onTagInstead).toHaveBeenCalled();
  });

  it("hides the Tag to an existing issue link without a handler", () => {
    stubApi();
    renderDialog();
    expect(screen.queryByRole("button", { name: "Tag to an existing issue instead" })).not.toBeInTheDocument();
  });
});

describe("Copy a prompt from a message", () => {
  it("copies the drafted prompt, saves only a prompt flag and creates no issue", async () => {
    const calls = stubApi();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderDialog();
    typeNote();
    await choose("Copy a prompt");
    await waitFor(() => expect(screen.getByLabelText("Prompt for a new session")).toHaveValue("Fix the hidden timeout"));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Repo" })).toHaveValue("C:\\work\\alpha"));
    expect(screen.getByText("The prompt names this repo. Open the session there yourself.")).toBeInTheDocument();

    // The prompt box is editable and what is copied is what is in it.
    fireEvent.change(screen.getByLabelText("Prompt for a new session"), { target: { value: "Fix the hidden timeout, edited" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }));

    expect(await screen.findByText("Prompt copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("Fix the hidden timeout, edited");
    expect(flagCalls(calls)).toHaveLength(1);
    expect(flagCalls(calls)[0].body).toMatchObject({ ending: "prompt" });
    expect(calls.some((call) => call.url === "/api/issues" && call.method === "POST")).toBe(false);
    expect(calls.some((call) => call.url.endsWith("/write"))).toBe(false);
    // The FlagIssue board's done state offers Close only: no second copy button.
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copy again|Copied/ })).toBeNull();
    expect(
      within(screen.getByRole("status")).getByText(
        "Paste it into a new Claude Code session in alpha. No issue was made: the flag is kept on its own, with no issue.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show in Issues" })).not.toBeInTheDocument();
  });
});

describe("when no repo is available", () => {
  it.each([
    ["Copy a prompt", "Copy prompt"],
    ["Write an issue", "Create issue"],
  ])("says so instead of an empty Repo select and keeps %s disabled", async (step, primary) => {
    stubApi({ targets: [] });
    renderDialog();
    typeNote();
    await choose(step);
    expect(await screen.findByText("No repos are available. Add a project first.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Repo/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: primary })).toBeDisabled());
  });
});

describe("when Create issue fails", () => {
  it("keeps the dialog open with the note and title, says nothing was saved, and Try again retries", async () => {
    const calls = stubApi({ flagStatus: 409 });
    renderDialog();
    typeNote("The retry hides the timeout.");
    await choose("Write an issue");
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Startup helper hides the timeout"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "My own title" } });
    fireEvent.click(screen.getByRole("button", { name: "Create issue" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't create the issue. The message is not flagged and nothing was saved. Your note and the title are still here. Try again.",
    );
    expect(screen.getByLabelText("What did you notice?")).toHaveValue("The retry hides the timeout.");
    expect(screen.getByLabelText("Title")).toHaveValue("My own title");
    expect(screen.getByRole("dialog", { name: "Flag an issue" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(flagCalls(calls)).toHaveLength(2));
    expect(flagCalls(calls)[1].body).toMatchObject({ title: "My own title", note: "The retry hides the timeout." });
  });

  it("says a message is already flagged instead of the create failure when the server says so", async () => {
    stubApi({ flagStatus: 409, flagDetail: "This message is already flagged" });
    renderDialog();
    typeNote();
    await choose("Write an issue");
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Startup helper hides the timeout"));
    fireEvent.click(screen.getByRole("button", { name: "Create issue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This message is already flagged Nothing was saved.");
  });
});
