import { QueryClientProvider } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { TerminalChangesFile, TerminalChangesResponse, TerminalFileDiff } from "../../api/types";
import { ChangesView } from "./ChangesView";

vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

const file = (path: string, extra: Partial<TerminalChangesFile> = {}): TerminalChangesFile => ({
  path, added: 2, deleted: 1, binary: false, committed: false, ...extra,
});

const list = (files: TerminalChangesFile[], extra: Partial<TerminalChangesResponse> = {}): TerminalChangesResponse => ({
  available: true, reason: null, base_commit_short: "abc1234", files, truncated: false, ...extra,
});

const diffOf = (extra: Partial<TerminalFileDiff> = {}): TerminalFileDiff => ({
  available: true, reason: null, path: "a.py", binary: false, truncated: false,
  hunks: [[
    { kind: "removed", old_no: 4, new_no: null, text: "old line" },
    { kind: "added", old_no: null, new_no: 4, text: "new <b>line</b>" },
  ]],
  ...extra,
});

function stubDiff(body: TerminalFileDiff | 404 | 500) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      typeof body === "number"
        ? new Response(JSON.stringify({ detail: "no" }), { status: body, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }),
    ),
  );
}

type Query = Parameters<typeof ChangesView>[0]["changes"];

function query(partial: Partial<UseQueryResult<TerminalChangesResponse>>): Query {
  return { isPending: false, isError: false, refetch: vi.fn(), ...partial } as unknown as Query;
}

function ui(changes: Query, extra: Partial<Parameters<typeof ChangesView>[0]> = {}) {
  return (
    <QueryClientProvider client={createQueryClient()}>
      <ChangesView changes={changes} portalId="mock-1" canAsk={false} onAsk={() => {}} {...extra} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ChangesView", () => {
  it("requests an open entry's diff again when the list changes its counts", async () => {
    stubDiff(diffOf());
    const client = createQueryClient();
    const view = (files: TerminalChangesFile[]) => (
      <QueryClientProvider client={client}>
        <ChangesView changes={query({ data: list(files) })} portalId="mock-1" canAsk={false} onAsk={() => {}} />
      </QueryClientProvider>
    );
    const { rerender } = render(view([file("a.py")]));
    await screen.findByText("old line");
    const diffCalls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    const before = diffCalls();

    rerender(view([file("a.py", { added: 9 })]));

    await vi.waitFor(() => expect(diffCalls()).toBe(before + 1));
  });

  it("does not request the diff again when the list is unchanged", async () => {
    stubDiff(diffOf());
    const client = createQueryClient();
    const view = (files: TerminalChangesFile[]) => (
      <QueryClientProvider client={client}>
        <ChangesView changes={query({ data: list(files) })} portalId="mock-1" canAsk={false} onAsk={() => {}} />
      </QueryClientProvider>
    );
    const { rerender } = render(view([file("a.py")]));
    await screen.findByText("old line");
    const before = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;

    rerender(view([file("a.py")]));
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
  });

  it("shows the summary with summed counts and the committed labels", async () => {
    stubDiff(diffOf());
    render(ui(query({ data: list([file("a.py", { committed: true }), file("b.py", { added: 5, deleted: 0 })]) })));

    expect(screen.getByText("2 files changed, +7 -1")).toBeInTheDocument();
    expect(screen.getByText("Committed")).toBeInTheDocument();
    expect(screen.getByText("Not committed")).toBeInTheDocument();
    await screen.findAllByText("old line");
  });

  it("says '1 file changed' for a single file", async () => {
    stubDiff(diffOf());
    render(ui(query({ data: list([file("a.py")]) })));

    expect(screen.getByText("1 file changed, +2 -1")).toBeInTheDocument();
    await screen.findByText("old line");
  });

  it("notes that only the first files are shown when the list is truncated", async () => {
    stubDiff(diffOf());
    render(ui(query({ data: list([file("a.py")], { truncated: true }) })));

    expect(screen.getByText("Showing the first 1 files.")).toBeInTheDocument();
    await screen.findByText("old line");
  });

  it("renders diff text as plain text with line numbers and marks", async () => {
    stubDiff(diffOf());
    render(ui(query({ data: list([file("a.py")]) })));

    const added = await screen.findByText("new <b>line</b>");
    expect(added.querySelector("b")).toBeNull();
    const row = added.closest("div") as HTMLElement;
    expect(row).toHaveTextContent("4+new <b>line</b>");
  });

  it("closing an entry hides its diff but keeps its header", async () => {
    stubDiff(diffOf());
    render(ui(query({ data: list([file("a.py")]) })));
    await screen.findByText("old line");

    fireEvent.click(screen.getByRole("button", { name: /a\.py/ }));

    expect(screen.queryByText("old line")).toBeNull();
    expect(screen.getByRole("button", { name: /a\.py/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps a closed entry closed and opens a new file when the list refreshes", async () => {
    stubDiff(diffOf());
    const view = render(ui(query({ data: list([file("a.py")]) })));
    await screen.findByText("old line");
    fireEvent.click(screen.getByRole("button", { name: /a\.py/ }));

    view.rerender(ui(query({ data: list([file("a.py"), file("b.py")]) })));

    expect(screen.getByRole("button", { name: /a\.py/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /b\.py/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("does not load a diff while its entry is closed", async () => {
    stubDiff(diffOf());
    render(ui(query({ data: list([file("a.py")]) }), {}));
    await screen.findByText("old line");
    fireEvent.click(screen.getByRole("button", { name: /a\.py/ }));
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it("explains an empty list", () => {
    render(ui(query({ data: list([]) })));

    expect(screen.getByText("No changes yet")).toBeInTheDocument();
    expect(screen.getByText("Files Claude edits will show up here as a diff.")).toBeInTheDocument();
  });

  it("says files are unavailable with the reason", () => {
    render(ui(query({ data: list([], { available: false, reason: "folder_missing" }) })));

    expect(screen.getByText("Files unavailable")).toBeInTheDocument();
    expect(screen.getByText("The session's folder is gone.")).toBeInTheDocument();
  });

  it("says files are unavailable at once when the session's folder is missing, before the list answers", () => {
    render(ui(query({ isPending: true }), { folderMissing: true }));

    expect(screen.getByText("Files unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Loading changes")).not.toBeInTheDocument();
  });

  it("shows a loading line while the list loads", () => {
    render(ui(query({ isPending: true })));

    expect(screen.getByText("Loading changes")).toBeInTheDocument();
  });

  it("shows one sentence and Try again when the list fails to load", () => {
    const refetch = vi.fn();
    render(ui(query({ isError: true, refetch })));

    expect(screen.getByText("Couldn't load the changes.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("explains a binary file on one line without counts or a diff request", () => {
    stubDiff(diffOf());
    render(ui(query({ data: list([file("logo.png", { binary: true, added: null, deleted: null })]) })));

    expect(screen.getByText("No diff to show for a binary file.")).toBeInTheDocument();
    expect(screen.getByText("Not committed")).toBeInTheDocument();
    expect(screen.queryByText(/^\+\d/)).toBeNull();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("says a too-large diff is not shown in full", async () => {
    stubDiff(diffOf({ truncated: true }));
    render(ui(query({ data: list([file("a.py")]) })));

    expect(await screen.findByText("This diff is too large to show in full.")).toBeInTheDocument();
    expect(screen.getByText("old line")).toBeInTheDocument();
  });

  it("says a file that left the list is no longer changed when its diff is a 404", async () => {
    stubDiff(404);
    render(ui(query({ data: list([file("a.py")]) })));

    expect(await screen.findByText("This file is no longer changed.")).toBeInTheDocument();
  });

  it("offers Try again when a diff fails to load", async () => {
    stubDiff(500);
    render(ui(query({ data: list([file("a.py")]) })));

    expect(await screen.findByText(/Couldn't load the diff\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows Ask Claude only when asking is possible and passes the path", async () => {
    stubDiff(diffOf());
    const onAsk = vi.fn();
    const view = render(ui(query({ data: list([file("a.py")]) }), { onAsk }));
    expect(screen.queryByRole("button", { name: "Ask Claude" })).toBeNull();

    view.rerender(ui(query({ data: list([file("a.py")]) }), { onAsk, canAsk: true }));
    fireEvent.click(screen.getByRole("button", { name: "Ask Claude" }));

    expect(onAsk).toHaveBeenCalledWith("a.py");
    await screen.findByText("old line");
  });

  it("opens the focused entry again and refreshes once for a path not in the list", async () => {
    stubDiff(diffOf());
    const refresh = vi.fn();
    const changes = query({ data: list([file("a.py")]) }) as Query;
    changes.refresh = refresh;
    const view = render(ui(changes, { focusPath: "missing.py" }));
    expect(refresh).toHaveBeenCalledTimes(1);

    view.rerender(ui(changes, { focusPath: "missing.py" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    await screen.findByText("old line");
  });

  it("opens the focused entry once a refresh brings the missing file", async () => {
    stubDiff(diffOf());
    const refresh = vi.fn();
    const before = query({ data: list([file("a.py")]) }) as Query;
    before.refresh = refresh;
    const view = render(ui(before, { focusPath: "b.py" }));
    fireEvent.click(screen.getByRole("button", { name: /a\.py/ }));

    const after = query({ data: list([file("a.py"), file("b.py")]) }) as Query;
    after.refresh = refresh;
    view.rerender(ui(after, { focusPath: "b.py" }));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /b\.py/ })).toHaveAttribute("aria-expanded", "true");
    await screen.findByText("old line");
  });

  it("opens and scrolls to the same file again when the focus count rises", async () => {
    stubDiff(diffOf());
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const changes = query({ data: list([file("a.py")]) });
    const view = render(ui(changes, { focusPath: "a.py", focusCount: 1 }));
    await screen.findByText("old line");
    fireEvent.click(screen.getByRole("button", { name: /a\.py/ }));
    expect(screen.getByRole("button", { name: /a\.py/ })).toHaveAttribute("aria-expanded", "false");

    view.rerender(ui(changes, { focusPath: "a.py", focusCount: 2 }));

    expect(screen.getByRole("button", { name: /a\.py/ })).toHaveAttribute("aria-expanded", "true");
    expect(scroll).toHaveBeenCalledTimes(2);
    await screen.findByText("old line");
  });

  it("requests a diff only once the observer reports its entry near the viewport", async () => {
    stubDiff(diffOf());
    let report: (isIntersecting: boolean) => void = () => {};
    class FakeObserver {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        report = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    render(ui(query({ data: list([file("a.py")]) }), {}));
    expect(screen.getByText("Loading the diff")).toBeInTheDocument();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    act(() => report(false));
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    act(() => report(true));
    await screen.findByText("old line");
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });
});
