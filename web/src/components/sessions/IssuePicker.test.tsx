import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FlaggedIssue } from "../../api/types";
import { IssuePicker } from "./IssuePicker";

function issue(id: number, title: string, over: Partial<FlaggedIssue> = {}): FlaggedIssue {
  return {
    id, kind: "issue", title, description: "", repo: "the-ledger", status: "open", created_at: "2026-12-14T09:00:00Z",
    updated_at: "2026-12-14T09:00:00Z", issue_url: "", sessions: [], found_in: null, evidence: [], evidence_count: 0, notes: [], added_by_user: false, next_action: "", ...over,
  };
}

const ISSUES = [
  issue(1, "Widget tests need port 8501 to be free", { evidence_count: 4, status: "written" }),
  issue(2, "Focus ring token missing in dark theme", { repo: "ui-library", evidence_count: 1 }),
  issue(3, "Toast hides under the keyboard on tablets", { status: "closed", evidence_count: 2 }),
];

function stubIssues(issues: FlaggedIssue[], failing = false) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      failing
        ? new Response(JSON.stringify({ detail: "down" }), { status: 500, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ issues }), { status: 200, headers: { "content-type": "application/json" } }),
    ),
  );
}

function renderPicker(over: Partial<Parameters<typeof IssuePicker>[0]> = {}) {
  const props = {
    subject: { kind: "message" as const, title: "Flaky widget startup test", meta: "Tool result · 02:38", excerpt: "Address already in use: 127.0.0.1:8501" },
    initialNote: "Same port error.",
    onAdd: vi.fn(async () => {}),
    onRaise: vi.fn(),
    onCancel: vi.fn(),
    ...over,
  };
  render(
    <QueryClientProvider client={createQueryClient()}>
      <IssuePicker {...props} />
    </QueryClientProvider>,
  );
  return props;
}

afterEach(() => vi.unstubAllGlobals());

describe("the issue picker", () => {
  it("lists every issue, Resolved too, with status, repo and evidence count, and Add as evidence waits with its reason", async () => {
    stubIssues(ISSUES);
    renderPicker();
    expect(await screen.findByText("Widget tests need port 8501 to be free")).toBeInTheDocument();
    expect(screen.getByText("Resolved")).toBeInTheDocument();
    expect(screen.getByText("4 evidence items")).toBeInTheDocument();
    expect(screen.getByText("1 evidence item")).toBeInTheDocument();
    expect(screen.getByText("ui-library")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add as evidence" })).toBeDisabled();
    expect(screen.getByText("Choose an issue first.")).toBeInTheDocument();
  });

  it("puts a magnifier icon beside the search field", async () => {
    stubIssues(ISSUES);
    renderPicker();
    const field = await screen.findByLabelText("Find an issue");
    expect(field.parentElement?.querySelector("svg")).not.toBeNull();
  });

  it("narrows the list while typing and says how many match", async () => {
    stubIssues(ISSUES);
    renderPicker();
    await screen.findByText("Widget tests need port 8501 to be free");
    fireEvent.change(screen.getByLabelText("Find an issue"), { target: { value: "port" } });
    expect(screen.getByText("1 issue matches “port”.")).toBeInTheDocument();
    expect(screen.queryByText("Focus ring token missing in dark theme")).toBeNull();
  });

  it("starts the evidence note as the flag note and adds the chosen issue", async () => {
    stubIssues(ISSUES);
    const props = renderPicker();
    fireEvent.click(await screen.findByRole("radio", { name: /Widget tests need port/ }));
    const note = screen.getByLabelText("Note on this evidence") as HTMLTextAreaElement;
    expect(note.value).toBe("Same port error.");
    expect(screen.queryByText("Choose an issue first.")).toBeNull();
    fireEvent.change(note, { target: { value: "Same port error, twice." } });
    fireEvent.click(screen.getByRole("button", { name: "Add as evidence" }));
    await waitFor(() => expect(props.onAdd).toHaveBeenCalledTimes(1));
    expect(props.onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "Same port error, twice.");
  });

  it("shows the failure, keeps the picker open and offers Try again", async () => {
    stubIssues(ISSUES);
    const onAdd = vi.fn().mockRejectedValueOnce(new Error("Couldn't add the message to the issue. The flag is kept. Try again.")).mockResolvedValue(undefined);
    renderPicker({ onAdd });
    fireEvent.click(await screen.findByRole("radio", { name: /Focus ring/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add as evidence" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The flag is kept");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
  });

  it("says no issue matches and offers Clear search and Raise a new issue", async () => {
    stubIssues(ISSUES);
    const props = renderPicker();
    await screen.findByText("Widget tests need port 8501 to be free");
    fireEvent.change(screen.getByLabelText("Find an issue"), { target: { value: "cache" } });
    expect(screen.getByText("No issue matches “cache”.")).toBeInTheDocument();
    expect(screen.getByText(/Nothing to choose from/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add as evidence" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Raise a new issue" }));
    expect(props.onRaise).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("Focus ring token missing in dark theme")).toBeInTheDocument();
  });

  it("says there are no issues yet and leads to Raise a new issue", async () => {
    stubIssues([]);
    const props = renderPicker();
    expect(await screen.findByText("No issues to tag yet")).toBeInTheDocument();
    expect(screen.getByText(/nothing to tag this message to/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Find an issue")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Raise a new issue" }));
    expect(props.onRaise).toHaveBeenCalled();
  });

  it("words the empty state for a checkpoint", async () => {
    stubIssues([]);
    renderPicker({ subject: { kind: "checkpoint", title: "Terminal redesign", meta: "Checkpoint 07:50", excerpt: "2 web tests fail" } });
    expect(await screen.findByText(/Raise one from this checkpoint/)).toBeInTheDocument();
  });

  it("hides Raise a new issue when it is not offered and cancels", async () => {
    stubIssues([]);
    const props = renderPicker({ onRaise: undefined });
    await screen.findByText("No issues to tag yet");
    expect(screen.queryByRole("button", { name: "Raise a new issue" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancel).toHaveBeenCalled();
  });

  it("says when the issues could not be loaded", async () => {
    stubIssues([], true);
    renderPicker();
    expect(await screen.findByText("The issues could not be loaded.")).toBeInTheDocument();
  });
});
