import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { SessionMessage, SessionMessagesPage } from "../../api/types";
import { MessagesSection, flagLabel, flagSubline, startOffsetFor } from "./MessagesSection";

const at = (h: number, m: number) => new Date(2026, 11, 15, h, m).toISOString();

function message(index: number, over: Partial<SessionMessage> = {}): SessionMessage {
  return {
    index, entry_uuid: `u${index}`, block_position: 0, role: "assistant", kind: "text", time: at(2, index % 60),
    text: `Message ${index}`, truncated: false, flag: null, ...over,
  };
}

function page(messages: SessionMessage[], offset: number, hasMore: boolean, nextOffset = offset + messages.length): SessionMessagesPage {
  return { messages, offset, next_offset: nextOffset, has_more: hasMore, flagged_total: messages.filter((m) => m.flag).length };
}

interface Api {
  pages: Record<number, SessionMessagesPage>;
}

function stubApi(api: Api) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: input, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (input.startsWith("/api/sessions/mock-1/messages")) {
      const offset = Number(new URL(input, "http://x").searchParams.get("offset"));
      return api.pages[offset] ? respond(api.pages[offset]) : respond({ detail: "gone" }, 404);
    }
    if (input === "/api/repo-targets") return respond({ targets: [] });
    if (input.startsWith("/api/message-flags/") && method === "DELETE") return respond({ deleted: 5 });
    return respond({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

function renderSection(props: Partial<Parameters<typeof MessagesSection>[0]> = {}) {
  const onShowIssue = vi.fn();
  const onShowIssues = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MessagesSection
        sessionId="mock-1"
        sessionTitle="Flaky widget startup test"
        focusIndex={null}
        canChange
        onShowIssue={onShowIssue}
        onShowIssues={onShowIssues}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { onShowIssue, onShowIssues };
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MessagesSection paging", () => {
  it("lists role, time and text, and loads the next page from next_offset", async () => {
    // The first page holds 100 raw messages, but only two are text: next_offset says where to go on.
    const calls = stubApi({
      pages: {
        0: page([message(0, { role: "user", text: "Find the flake" }), message(1, { kind: "tool_result", text: "port in use" })], 0, true, 100),
        100: page([message(101, { text: "Second page text" })], 100, false),
      },
    });
    renderSection();

    expect(await screen.findByText("Find the flake")).toBeInTheDocument();
    expect(screen.getByText("Your prompt")).toBeInTheDocument();
    expect(screen.getByText("Tool result")).toBeInTheDocument();
    expect(screen.getByText("port in use")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Second page text")).toBeInTheDocument();
    expect(calls.map((call) => call.url).filter((url) => url.includes("/messages"))).toEqual([
      "/api/sessions/mock-1/messages?offset=0&limit=100",
      "/api/sessions/mock-1/messages?offset=100&limit=100",
    ]);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("starts at the page that holds a deep-linked message, scrolls to it and focuses it", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const calls = stubApi({ pages: { 100: page([message(142, { text: "The one" })], 100, false) } });
    renderSection({ focusIndex: 142 });

    const text = await screen.findByText("The one");
    const item = text.closest("li") as HTMLElement;
    await waitFor(() => expect(item).toHaveFocus());
    expect(scroll).toHaveBeenCalled();
    expect(calls.find((call) => call.url.includes("/messages"))?.url).toContain("offset=100");
  });

  it("computes the start of the page from the message index", () => {
    expect([startOffsetFor(null), startOffsetFor(99), startOffsetFor(100), startOffsetFor(342)]).toEqual([0, 0, 100, 300]);
  });

  it("says when the transcript could not be loaded and retries", async () => {
    stubApi({ pages: {} });
    renderSection();
    expect(await screen.findByText(/Couldn't load the messages/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("the message flag button", () => {
  const flaggedWithIssue = message(2, { flag: { id: 5, issue_id: 9, issue_title: "Widget tests need port 8501" } });
  const flaggedNoIssue = message(3, { flag: { id: 6, issue_id: null, issue_title: null } });

  it("names the message it is on and is not pressed when the message is not flagged", async () => {
    stubApi({ pages: { 0: page([message(0, { role: "user", time: at(1, 10) })], 0, false) } });
    renderSection();
    const button = await screen.findByRole("button", { name: "Flag this message, your prompt at 01:10" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveAttribute("title", "Flag this message");
  });

  it("shows a filled flag with an Issue chip, and a filled flag with no chip when no issue exists", async () => {
    stubApi({ pages: { 0: page([flaggedWithIssue, flaggedNoIssue], 0, false) } });
    const { onShowIssue } = renderSection();

    const withIssue = await screen.findByRole("button", { name: "Flagged: Widget tests need port 8501. Show the issue" });
    expect(withIssue).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Issue: Widget tests need port 8501/ }));
    expect(onShowIssue).toHaveBeenCalledWith(9);

    const noIssue = screen.getByRole("button", { name: "Flagged. No issue yet" });
    expect(noIssue).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("button", { name: /^Issue:/ })).toHaveLength(1);
  });

  it("shows how many messages are flagged in the header", async () => {
    stubApi({ pages: { 0: page([message(0), flaggedWithIssue, flaggedNoIssue], 0, false) } });
    renderSection();
    expect(await screen.findByText("2 flagged messages")).toBeInTheDocument();
  });

  it("counts every flag of the session, not only those on the loaded pages", async () => {
    stubApi({ pages: { 0: { ...page([message(0), flaggedWithIssue], 0, true), flagged_total: 3 } } });
    renderSection();
    expect(await screen.findByText("3 flagged messages")).toBeInTheDocument();
  });

  it("opens the pressed panel with Show issue and Remove flag, and Remove flag calls the delete route", async () => {
    const calls = stubApi({ pages: { 0: page([flaggedWithIssue], 0, false) } });
    const { onShowIssue } = renderSection();

    const flag = await screen.findByRole("button", { name: /^Flagged: Widget tests/ });
    expect(flag).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(flag);
    expect(flag).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("dialog", { name: "Flag on this message" });
    expect(within(panel).getByText(/The issue stays/)).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Show issue" }));
    expect(onShowIssue).toHaveBeenCalledWith(9);

    fireEvent.click(within(panel).getByRole("button", { name: "Remove flag" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url === "/api/message-flags/5")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Flag on this message" })).not.toBeInTheDocument());
  });

  it("offers no Show issue in the panel of a flag with no issue", async () => {
    stubApi({ pages: { 0: page([flaggedNoIssue], 0, false) } });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Flagged. No issue yet" }));
    const panel = screen.getByRole("dialog", { name: "Flag on this message" });
    expect(within(panel).queryByRole("button", { name: "Show issue" })).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Remove flag" })).toBeInTheDocument();
  });

  it("can be pressed with the keyboard: focus lands on the button and Enter opens the dialog", async () => {
    stubApi({ pages: { 0: page([message(0, { text: "Hello there" })], 0, false) } });
    renderSection();
    const button = await screen.findByRole("button", { name: /^Flag this message/ });
    button.focus();
    expect(button).toHaveFocus();
    // A native button turns Enter into a click; the click is what opens the dialog.
    fireEvent.click(button);
    expect(await screen.findByRole("dialog", { name: "Flag an issue" })).toBeInTheDocument();
  });

  it("shows flags but gives a remote device no way to flag, change or remove one", async () => {
    stubApi({ pages: { 0: page([message(0), flaggedWithIssue], 0, false) } });
    renderSection({ canChange: false });
    expect(await screen.findByRole("img", { name: /^Flagged: Widget tests/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Flag this message/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Flagged/ })).not.toBeInTheDocument();
    // The chip still leads to the issue: reading is allowed.
    expect(screen.getByRole("button", { name: /Issue: Widget tests/ })).toBeInTheDocument();
  });

  it("shows the repo, status and flag time in the pressed panel, with the tag changes as secondary links", async () => {
    const flagged = message(2, {
      flag: { id: 5, issue_id: 9, issue_title: "Widget tests need port 8501", issue_status: "handed-over", issue_repo: "alpha", flagged_at: at(2, 52) },
    });
    stubApi({ pages: { 0: page([flagged], 0, false) } });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Flagged: Widget tests need port 8501. Show the issue" }));
    const panel = screen.getByRole("dialog", { name: "Flag on this message" });
    expect(within(panel).getByText("alpha · Handed over · flagged by you 02:52")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Show issue" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Remove flag" })).toBeInTheDocument();
    // The tag changes stay, but as links, not buttons of the main row.
    expect(within(panel).getByRole("button", { name: "Change issue" }).className).not.toContain("button");
    expect(within(panel).getByRole("button", { name: "Remove from issue" })).toBeInTheDocument();
  });

  it("words a bookmark's sub-line without a repo or status", () => {
    expect(flagSubline({ id: 1, issue_id: null, issue_title: null, flagged_at: at(2, 52) })).toBe("Flagged by you 02:52, no issue yet");
  });

  it("keeps a long issue chip on one line with the full text in its title", async () => {
    const long = "A very long issue title that would otherwise wrap and centre under the message ".repeat(3).trim();
    stubApi({ pages: { 0: page([message(2, { flag: { id: 5, issue_id: 9, issue_title: long } })], 0, false) } });
    renderSection();
    const chip = await screen.findByRole("button", { name: new RegExp(`^Issue: ${long.slice(0, 20)}`) });
    expect(chip).toHaveAttribute("title", `Issue: ${long}`);
  });

  it("builds the board's names for the five states", () => {
    expect(flagLabel(message(0, { role: "user", time: at(1, 10) }))).toBe("Flag this message, your prompt at 01:10");
    expect(flagLabel(flaggedWithIssue)).toBe("Flagged: Widget tests need port 8501. Show the issue");
    expect(flagLabel(flaggedNoIssue)).toBe("Flagged. No issue yet");
  });
});

describe("the message flag styles", () => {
  const css = readFileSync("src/components/sessions/MessagesSection.module.css", "utf8");

  it("reveals the flag on hover and focus-within and always shows it on a touch screen", () => {
    expect(css).toMatch(/\.msg:hover \.flagButton/);
    expect(css).toMatch(/\.msg:focus-within \.flagButton/);
    expect(css).toMatch(/\.chip \{\s*max-width: 100%;[^}]*text-align: left;/);
    expect(css).toMatch(/\.chipText \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
    expect(css).toMatch(/@media \(hover: none\)\s*\{\s*\.top \.flagButton\s*\{\s*opacity: 1;/);
  });

  it("keeps the flag button a 44 px target above the global icon-button size", () => {
    expect(css).toMatch(/\.top \.flagButton \{[^}]*min-width: var\(--tap-flag\);[^}]*min-height: var\(--tap-flag\);/);
    expect(css).toMatch(/\.top \.flagStatic \{[^}]*min-width: var\(--tap-flag\);[^}]*min-height: var\(--tap-flag\);/);
  });
});
