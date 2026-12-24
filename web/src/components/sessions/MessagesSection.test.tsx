import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { MessageFlag, SessionMessage, SessionMessagesPage } from "../../api/types";
import { MessagesSection, flagLabel, startOffsetFor } from "./MessagesSection";

const at = (h: number, m: number) => new Date(2026, 11, 15, h, m).toISOString();

function flag(over: Partial<MessageFlag> = {}): MessageFlag {
  return {
    id: 5, session_id: "mock-1", message_index: 2, flagged_at: at(2, 52), note: "", follow_up_id: 9,
    follow_up_title: "Widget tests need port 8501", follow_up_kind: "fix-later", follow_up_status: "waiting", issue_url: "", ...over,
  };
}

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
  followUps?: unknown[];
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
    if (input === "/api/follow-ups") return respond({ follow_ups: api.followUps ?? [] });
    if (input === "/api/follow-ups/9/done") return respond({ follow_up: {}, action_id: "a9" });
    if (input === "/api/follow-ups/9/undo") return respond({ follow_up: {} });
    return respond({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

function Search() {
  return <span data-testid="search">{useLocation().search}</span>;
}

function renderSection(props: Partial<Parameters<typeof MessagesSection>[0]> = {}) {
  const onShowIssue = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
      <Search />
      <MessagesSection
        sessionId="mock-1"
        sessionTitle="Flaky widget startup test"
        focusIndex={null}
        canChange
        onShowIssue={onShowIssue}
        {...props}
      />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onShowIssue };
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
  const flaggedFix = message(2, { flag: flag() });
  const flaggedBookmark = message(3, { flag: flag({ id: 6, follow_up_id: 10, follow_up_title: "Message 3", follow_up_kind: "bookmark" }) });

  it("names the message it is on and is not pressed when the message is not flagged", async () => {
    stubApi({ pages: { 0: page([message(0, { role: "user", time: at(1, 10) })], 0, false) } });
    renderSection();
    const button = await screen.findByRole("button", { name: "Flag this message, your prompt at 01:10" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveAccessibleDescription("Opens the flag dialog. Next, choose Fix later, Bookmark or Hand over.");
  });

  it("shows a filled flag with a chip of its kind and status, which opens its trail", async () => {
    stubApi({ pages: { 0: page([flaggedFix, flaggedBookmark], 0, false) } });
    const { onShowIssue } = renderSection();

    const filled = await screen.findByRole("button", { name: "Flagged: Widget tests need port 8501. Show the follow-up" });
    expect(filled).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Fix later · Waiting" }));
    expect(onShowIssue).toHaveBeenCalledWith(9);
    expect(screen.getByRole("button", { name: "Bookmark · Waiting" })).toHaveAttribute("title", "Message 3");
  });

  it("shows how many messages are flagged in the header", async () => {
    stubApi({ pages: { 0: page([message(0), flaggedFix, flaggedBookmark], 0, false) } });
    renderSection();
    expect(await screen.findByText("2 flagged messages")).toBeInTheDocument();
  });

  it("counts every flag of the session, not only those on the loaded pages", async () => {
    stubApi({ pages: { 0: { ...page([message(0), flaggedFix], 0, true), flagged_total: 3 } } });
    renderSection();
    expect(await screen.findByText("3 flagged messages")).toBeInTheDocument();
  });

  it("opens a panel on a filled flag with the status, and Mark done then Undo take the action back", async () => {
    const calls = stubApi({ pages: { 0: page([flaggedFix], 0, false) } });
    renderSection();
    const button = await screen.findByRole("button", { name: /^Flagged: Widget tests/ });
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("group", { name: "Flag on this message" });
    expect(within(panel).getByText("Waiting in Follow-ups")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Mark done" }));

    const said = await within(panel).findByRole("status");
    expect(said).toHaveTextContent("Marked done. It is under Done in Follow-ups.");
    expect(said).toHaveFocus();
    expect(within(panel).queryByRole("button", { name: "Mark done" })).toBeNull();
    // The flag stays filled once its follow-up is Done.
    expect(screen.getByRole("button", { name: /^Flagged: Widget tests/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(panel).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.find((c) => c[0] === "/api/follow-ups/9/undo")?.[1]?.body).toBe(
        JSON.stringify({ action_id: "a9" }),
      ),
    );
    // Undo is gone, so the focus goes to Mark done, where Escape still closes only the panel.
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Mark done" })).toHaveFocus());
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Flag on this message" })).toBeNull();
    expect(button).toHaveFocus();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("names the session that continues the follow-up in the panel", async () => {
    const picked = message(2, { flag: flag({ follow_up_status: "picked-up" }) });
    stubApi({ pages: { 0: page([picked], 0, false) }, followUps: [{ id: 9, current_session: { title: "Day two" } }] });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: /^Flagged/ }));
    expect(await screen.findByText("Picked up. Continued in Day two.")).toBeInTheDocument();
  });

  it("opens the Follow-ups list at the follow-up's status from View in Follow-ups", async () => {
    stubApi({ pages: { 0: page([message(2, { flag: flag({ follow_up_status: "done" }) })], 0, false) } });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: /^Flagged/ }));
    fireEvent.click(screen.getByRole("button", { name: "View in Follow-ups" }));
    expect(screen.getByTestId("search").textContent).toBe("?view=followups&status=done");
  });

  it("closes the panel with Escape and gives the flag the focus back", async () => {
    stubApi({ pages: { 0: page([flaggedFix], 0, false) } });
    renderSection();
    const button = await screen.findByRole("button", { name: /^Flagged/ });
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("button", { name: "Mark done" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Flag on this message" })).toBeNull();
    expect(button).toHaveFocus();
  });

  it("can be pressed with the keyboard: focus lands on the button and Enter opens the dialog", async () => {
    stubApi({ pages: { 0: page([message(0, { text: "Hello there" })], 0, false) } });
    renderSection();
    const button = await screen.findByRole("button", { name: /^Flag this message/ });
    button.focus();
    expect(button).toHaveFocus();
    // A native button turns Enter into a click; the click is what opens the dialog.
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Flag this message" });
    expect(dialog).toHaveTextContent("Flaky widget startup test");
    expect(dialog).toHaveTextContent("Hello there");
  });

  it("shows flags but gives a remote device no way to flag or change one", async () => {
    stubApi({ pages: { 0: page([message(0), flaggedFix], 0, false) } });
    renderSection({ canChange: false });
    expect(await screen.findByRole("img", { name: /^Flagged: Widget tests/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Flag this message/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Flagged/ })).not.toBeInTheDocument();
    // The chip still leads to the follow-up: reading is allowed.
    expect(screen.getByRole("button", { name: "Fix later · Waiting" })).toBeInTheDocument();
  });

  it("builds the names of the flag button", () => {
    expect(flagLabel(message(0, { role: "user", time: at(1, 10) }))).toBe("Flag this message, your prompt at 01:10");
    expect(flagLabel(flaggedFix)).toBe("Flagged: Widget tests need port 8501. Show the follow-up");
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
