import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { LiveSession } from "../../api/types";
import { LiveControl } from "./LiveControl";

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
    last_auto_approved: lastAutoApproved,
  };
}

function renderControl(live: LiveSession) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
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

describe("LiveControl actions", () => {
  it("offers Open repo window and no terminal or resume control", async () => {
    renderControl(session(null));
    await screen.findByText(/Nothing is waiting on you/);

    expect(screen.getByRole("button", { name: "Open repo window" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open terminal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });
});

describe("LiveControl phone states", () => {
  function renderWith(handler: (url: string, init?: RequestInit) => Response) {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => handler(url, init)));
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <LiveControl sessionId="abc" session={session(null)} liveLoaded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("says the question already moved on in an alert with a Refresh button after a 409", async () => {
    renderWith((url, init) => {
      if (url.endsWith("/pending-decision")) {
        return json({ pending_decision: { id: "p1", tool_name: "Bash", tool_input: { command: "ls" } } });
      }
      if (init?.method === "POST") return json({ detail: "gone" }, 409);
      return json({ refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: true });
    });

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert).toHaveTextContent("This question was already answered or has timed out (409). Nothing was sent.");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("shows the Remote-off status line on another device", async () => {
    renderWith((url) => {
      if (url.endsWith("/pending-decision")) return json({ pending_decision: null });
      return json({ refreshed_at: null, is_local: false, remote_mode: REMOTE_OFF, relay_hook_seen: true });
    });

    const line = await screen.findByRole("status");
    expect(line).toHaveTextContent(
      "Remote mode is off. Answering from this device is unavailable. Turn it on from the PC the Ledger runs on.",
    );
  });
});
