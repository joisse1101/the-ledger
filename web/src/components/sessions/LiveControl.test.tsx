import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { LiveSession } from "../../api/types";
import { LiveControl } from "./LiveControl";

// jsdom has no IndexedDB: a stand-in for the device key store (nothing paired).
vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

const REMOTE_OFF = { enabled: false, expires_at: null, state: "off", step: null, reason: null };

function session(lastAutoApproved: LiveSession["last_auto_approved"]): LiveSession {
  return {
    session_id: "abc",
    pid: 1,
    name: "n",
    project: "p",
    title: "t",
    status: "your-turn", status_label: "Your turn", status_raw: "idle", waiting_for: "", quiet_minutes: null,
    kind: "interactive",
    started_at: null,
    updated_at: null,
    last_message: "",
    first_prompt: "",
    git_branch: "",
    context: null,
    compact: null,
    pending_decision: null,
    auto_approve: true,
    auto_approve_by: null,
    last_auto_approved: lastAutoApproved,
  };
}

const fetched: string[] = [];

function renderControl(live: LiveSession, runsElsewhere = false) {
  fetched.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      fetched.push(url);
      const respond = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (runsElsewhere && url === "/api/terminals/resume") {
        return respond({ detail: "exit it there first", state: "running_elsewhere", session_id: "abc" }, 409);
      }
      if (url.endsWith("/state")) {
        return respond({ state: "running_elsewhere", folder_exists: true, running: 0, max_running: 4 });
      }
      const body = url.endsWith("/pending-decision")
        ? { pending_decision: null }
        : { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: true };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <LiveControl sessionId="abc" session={live} liveLoaded />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LiveControl auto-approve line", () => {
  it("names the tool of the latest auto-approved prompt", async () => {
    renderControl(session({ tool_name: "Edit", at: "2026-01-01T12:00:00+00:00" }));
    expect(await screen.findByText(/Last auto-approved: Edit at/)).toBeInTheDocument();
  });

  it("has no such line when nothing was auto-approved", async () => {
    renderControl(session(null));
    await screen.findByText(/Nothing is waiting on you/);
    expect(screen.queryByText(/Last auto-approved/)).not.toBeInTheDocument();
  });
});

describe("LiveControl answer note", () => {
  it("announces 'Answer sent.' as a status above the idle text once the prompt is gone", async () => {
    let answered = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        let body: unknown = { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: true };
        if (url.endsWith("/pending-decision")) {
          body = {
            pending_decision: answered ? null : { id: "p1", tool_name: "Bash", tool_input: { command: "ls" } },
          };
        } else if (init?.method === "POST") {
          answered = true;
          body = { answered: "p1" };
        }
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <LiveControl sessionId="abc" session={session(null)} liveLoaded />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    // The answer, then the refetch that clears the prompt: two round trips, so allow more than the 1 s default.
    const status = await screen.findByRole("status", {}, { timeout: 5000 });
    expect(status).toHaveTextContent("Answer sent.");
    const idle = await screen.findByText(/Nothing is waiting on you/);
    expect(status.compareDocumentPosition(idle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("LiveControl open-terminal button", () => {
  it("links to the terminal when a portal session runs this session", async () => {
    renderControl({ ...session(null), terminal_id: "abc" });

    expect(await screen.findByRole("link", { name: "Open terminal" })).toHaveAttribute("href", "/terminals/abc");
  });

  it("has no button for a session started in the user's own terminal", async () => {
    renderControl(session(null));
    await screen.findByText(/Nothing is waiting on you/);

    expect(screen.queryByRole("link", { name: "Open terminal" })).not.toBeInTheDocument();
  });
});

describe("LiveControl resume button", () => {
  it("is offered for a session no portal terminal runs", async () => {
    renderControl(session(null));
    await screen.findByText(/Nothing is waiting on you/);

    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("is not offered when a portal terminal runs the session", async () => {
    renderControl({ ...session(null), terminal_id: "abc" });
    await screen.findByRole("link", { name: "Open terminal" });

    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("opens the transfer dialog when the server says the session runs outside the portal", async () => {
    renderControl(session(null), true);
    await screen.findByText(/Nothing is waiting on you/);

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));

    const dialog = await screen.findByRole("dialog", { name: "Move this session to the Ledger", hidden: true });
    expect(dialog).toHaveTextContent("Running in your terminal");
    expect(screen.queryByText(/both would write to it/)).not.toBeInTheDocument();
    expect(fetched).toContain("/api/terminals/resume");
    await waitFor(() => expect(fetched).toContain("/api/terminals/sessions/abc/state"));
  });
});
