import { readFileSync } from "node:fs";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FollowUp, FollowUpKind, FollowUpStatus } from "../../api/types";
import { SessionPickerDialog } from "./SessionPickerDialog";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();

const session = (id: string, title: string, project = "alpha", at = iso(15, 8, 25)) => ({ session_id: id, title, project, updated_at: at });

const SOURCE = session("mock-a", "Release lib", "alpha", iso(14, 9));
const NEXT = session("mock-b", "Day two");
const OTHER = session("mock-c", "Elsewhere", "beta", iso(2, 10));

function followUp(kind: FollowUpKind, status: FollowUpStatus = "waiting"): FollowUp {
  const flagged = {
    session_id: "mock-a", title: "Release lib", deleted: false, status: null, status_label: null,
    folder: "", folder_exists: true, how: "you" as const, at: iso(14, 9),
  };
  return {
    id: 14, kind, title: "Backup task retries", note: "", project: "alpha", status, issue_url: "",
    created_at: iso(14, 9), updated_at: iso(14, 9), flagged_in: flagged, current_session: null,
    steps: [], flags: [], notes: [], handover: null,
  };
}

function stubApi(item: FollowUp, { sessions = [SOURCE, NEXT, OTHER], linkStatus = 200, listFails = false } = {}) {
  const calls: { url: string; body: unknown }[] = [];
  const api = { listFails };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const respond = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      calls.push({ url: input, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (init?.method === "POST") {
        if (input.endsWith("/undo")) return respond({ follow_up: item });
        const status = item.kind === "handover" ? "done" : item.kind === "bookmark" ? "waiting" : "picked-up";
        const linked = { ...item, status, current_session: { ...item.flagged_in, session_id: "mock-b", title: "Day two", how: "hand" } };
        return linkStatus === 200
          ? respond({ follow_up: linked, action_id: "a-link" })
          : respond({ detail: "Session not found." }, linkStatus);
      }
      if (input.startsWith("/api/transcripts")) {
        if (api.listFails) return respond({ detail: "Broken" }, 500);
        const url = new URL(input, "http://mock");
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const offset = Number(url.searchParams.get("offset"));
        const found = sessions.filter((s) => s.title.toLowerCase().includes(q));
        return respond({ items: found.slice(offset, offset + Number(url.searchParams.get("limit"))), total: found.length });
      }
      return respond({ follow_ups: [item] });
    }),
  );
  return { calls, api };
}

const onLinked = vi.fn();

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function Opener({ reports = true }: { reports?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open picker
      </button>
      {open && <SessionPickerDialog followUpId={14} onClose={() => setOpen(false)} onLinked={reports ? onLinked : undefined} />}
    </>
  );
}

function openPicker({ reports = true } = {}) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/sessions?view=timeline&session=mock-a"]}>
        <Opener reports={reports} />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const opener = screen.getByRole("button", { name: "Open picker" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

const dialog = () => screen.getByRole("dialog", { hidden: true });
const radio = (name: RegExp) => screen.findByRole("radio", { name, hidden: true });
const button = (name: string) => within(dialog()).getByRole("button", { name, hidden: true });
const searchBox = () => within(dialog()).getByLabelText("Search sessions");
const type = (text: string) => fireEvent.change(searchBox(), { target: { value: text } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 8, 30));
  onLinked.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SessionPickerDialog", () => {
  it.each([
    ["handover", "waiting", "moves this handover to Done"],
    ["fix-later", "waiting", "moves this to Picked up"],
    ["fix-later", "picked-up", "keeps this Picked up"],
    ["bookmark", "waiting", "keeps the bookmark Waiting"],
  ] as [FollowUpKind, FollowUpStatus, string][])("a %s that is %s: says what linking does once a session is chosen", async (kind, status, effect) => {
    stubApi(followUp(kind, status));
    openPicker();

    await radio(/Day two/);
    expect(button("Link this session")).toBeDisabled();
    expect(button("Link this session")).toHaveAccessibleDescription("Choose a session first.");
    fireEvent.click(await radio(/Day two/));

    expect(button("Link this session")).toBeEnabled();
    expect(button("Link this session")).toHaveAccessibleDescription(new RegExp(`Links Day two and ${effect}\\. You can undo it\\.`));
    expect(button("Cancel")).toHaveAccessibleDescription("Closes this without changing anything.");
  });

  it("asks for one page, the follow-up's project first, and shows each session's project and time", async () => {
    const { calls } = stubApi(followUp("fix-later"));
    openPicker();

    expect(await radio(/Release lib/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Day two\s*alpha · today 08:25/, hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Elsewhere\s*beta · 2 Dec/, hidden: true })).toBeInTheDocument();
    const asked = calls.filter((c) => c.url.startsWith("/api/transcripts")).map((c) => c.url);
    expect(asked).toEqual(["/api/transcripts?first_project=alpha&search_names=true&sort=updated_at&dir=desc&limit=20&offset=0"]);
  });

  it("leaves out the handed-over session for a handover", async () => {
    stubApi(followUp("handover"));
    openPicker();

    await radio(/Day two/);
    expect(screen.queryByRole("radio", { name: /Release lib/, hidden: true })).toBeNull();
  });

  it("links the chosen session and closes", async () => {
    const { calls } = stubApi(followUp("handover"));
    openPicker();
    fireEvent.click(await radio(/Day two/));
    fireEvent.click(button("Link this session"));

    await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
    expect(onLinked).toHaveBeenCalled();
    expect(calls.find((c) => c.url === "/api/follow-ups/14/link")?.body).toEqual({ session_id: "mock-b" });
  });

  it("asks the server for a search, names it when nothing matches, and Clear search gives the list back", async () => {
    const { calls } = stubApi(followUp("fix-later"));
    openPicker();
    await radio(/Day two/);
    type("kubernetes");

    expect(await screen.findByText("No session matches “kubernetes”.")).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes("q=kubernetes"))).toBe(true);
    expect(within(dialog()).queryByRole("button", { name: "Link this session", hidden: true })).toBeNull();
    fireEvent.click(button("Clear search"));

    expect(searchBox()).toHaveValue("");
    expect(searchBox()).toHaveFocus();
    expect(await radio(/Day two/)).toBeInTheDocument();
  });

  it("loads the next page on Load more and focuses its first session", async () => {
    const many = Array.from({ length: 25 }, (_, i) => session(`mock-${i + 10}`, `Session ${i + 1}`));
    stubApi(followUp("fix-later"), { sessions: many });
    openPicker();
    await radio(/Session 1\s*alpha/);
    expect(screen.getAllByRole("radio", { hidden: true })).toHaveLength(20);
    fireEvent.click(button("Load more"));

    await waitFor(async () => expect(await radio(/Session 21\s*alpha/)).toHaveFocus());
    expect(screen.getAllByRole("radio", { hidden: true })).toHaveLength(25);
    expect(within(dialog()).queryByRole("button", { name: "Load more", hidden: true })).toBeNull();
  });

  it("says nothing changed for a session that is gone, and offers the list again", async () => {
    stubApi(followUp("handover"), { linkStatus: 404 });
    openPicker();
    fireEvent.click(await radio(/Day two/));
    fireEvent.click(button("Link this session"));

    const alert = await screen.findByText("Not linked.");
    expect(alert.closest('[role="alert"]')).toHaveTextContent("Nothing changed: pick another one.");
    expect(alert.closest('[role="alert"]')).toHaveFocus();
    fireEvent.click(button("Back to the sessions"));

    expect(searchBox()).toHaveFocus();
    expect(await radio(/Day two/)).not.toBeChecked();
    expect(button("Link this session")).toBeDisabled();
  });

  it("says the sessions could not be loaded and tries again", async () => {
    const { api } = stubApi(followUp("fix-later"), { listFails: true });
    openPicker();

    expect(await screen.findByText("Couldn't load the sessions.", {}, { timeout: 5000 })).toBeInTheDocument();
    api.listFails = false;
    fireEvent.click(button("Try again"));

    expect(await radio(/Day two/)).toBeInTheDocument();
  });

  it("shows that it is loading, has the focus in the search box, and Escape gives it back to the opener", async () => {
    stubApi(followUp("fix-later"));
    const opener = openPicker();

    expect(within(dialog()).getByText("Loading the sessions…")).toBeInTheDocument();
    expect(searchBox()).toHaveFocus();
    fireEvent(dialog(), new Event("cancel", { cancelable: true }));

    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe("SessionPickerDialog on a surface with no message of its own", () => {
  async function linkOne(kind: FollowUpKind) {
    const stub = stubApi(followUp(kind));
    const opener = openPicker({ reports: false });
    fireEvent.click(await radio(/Day two/));
    fireEvent.click(button("Link this session"));
    await within(dialog()).findByRole("button", { name: "View in Follow-ups", hidden: true });
    return { ...stub, opener };
  }

  const result = () => within(dialog()).getByRole("status", { hidden: true });

  it.each([
    ["handover", "Linked to Day two and marked done.", "Reopen it in Follow-ups"],
    ["fix-later", "Linked to Day two. Now Picked up.", "press Mark done in Follow-ups"],
    ["bookmark", "Linked to Day two. The bookmark stays Waiting until you press Mark done.", "find it in Follow-ups"],
  ] as [FollowUpKind, string, string][])("stays open and says what became of a %s, with the focus there", async (kind, line, next) => {
    await linkOne(kind);

    expect(result()).toHaveTextContent(line);
    expect(result()).toHaveTextContent(next);
    expect(result()).toHaveFocus();
    expect(button("Undo")).toHaveAccessibleDescription("Takes the link back and shows the sessions again.");
  });

  it("Undo takes the link back and shows the list again, saying so", async () => {
    const { calls } = await linkOne("handover");
    fireEvent.click(button("Undo"));

    const line = await screen.findByText("The link was undone. Choose a session, or press Cancel.");
    expect(line).toHaveFocus();
    expect(calls.find((c) => c.url === "/api/follow-ups/14/undo")?.body).toEqual({ action_id: "a-link" });
    expect(await radio(/Day two/)).not.toBeChecked();
    expect(button("Link this session")).toBeDisabled();
  });

  it("Close gives the focus back to the opener", async () => {
    const { opener } = await linkOne("handover");
    fireEvent.click(button("Close"));

    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("View in Follow-ups opens the list under the new status", async () => {
    await linkOne("handover");
    fireEvent.click(button("View in Follow-ups"));

    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(screen.getByTestId("search")).toHaveTextContent("?view=followups&status=done");
  });
});

describe("SessionPickerDialog's controls", () => {
  it("draws the search box as the app's field, and the radios in the brand accent", async () => {
    stubApi(followUp("fix-later"));
    openPicker();

    await radio(/Day two/);
    expect(searchBox()).toHaveClass("field");
    const css = readFileSync("src/components/sessions/SessionPickerDialog.module.css", "utf8");
    expect(css).toMatch(/\.row input \{[^}]*accent-color: var\(--brand-accent\)/);
  });
});


describe("as a sheet on a narrow screen", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  it("opens, closes with the header's close control and gives the focus back", async () => {
    stubApi(followUp("handover"));
    const opener = openPicker();
    await radio(/Day two/);
    expect(searchBox()).toHaveFocus();
    fireEvent.click(button("Close dialog"));
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe("a failed save", () => {
  it("shows the message above the sessions with the focus, and Retry with no Next line", async () => {
    stubApi(followUp("handover"), { linkStatus: 500 });
    openPicker();
    fireEvent.click(await radio(/Day two/));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      fireEvent.click(button(attempt ? "Retry" : "Link this session"));
      const alert = await within(dialog()).findByRole("alert", { hidden: true });
      await waitFor(() => expect(alert).toHaveFocus());
      expect(alert).toHaveTextContent("Not linked.");
      expect(alert.compareDocumentPosition(searchBox()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(button("Retry")).toBeEnabled();
      expect(dialog()).not.toHaveTextContent("Next: press Link this session");
    }
  });
});
