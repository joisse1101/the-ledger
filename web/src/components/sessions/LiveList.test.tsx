import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { LiveSession } from "../../api/types";
import { LiveList } from "./LiveList";

const REMOTE_OFF = { enabled: false, expires_at: null, state: "off", step: null, reason: null };

function session(id: string, autoApprove: boolean): LiveSession {
  return {
    session_id: id,
    pid: 1,
    name: `name-${id}`,
    project: `proj-${id}`,
    title: `title-${id}`,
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
    auto_approve: autoApprove,
    last_auto_approved: null,
  };
}

/** jsdom has no matchMedia; every query "matches", so the list renders as the wide table. */
function stubWideViewport() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function stubApi(hookSeen: boolean) {
  stubWideViewport();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body =
        url === "/api/live"
          ? { sessions: [session("on", true), session("off", false)] }
          : { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: hookSeen };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
}

function renderList() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <LiveList onSelect={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Live list's Auto-approve column", () => {
  it("is absent before a prompt has been relayed", async () => {
    stubApi(false);
    renderList();

    await screen.findByText("proj-on");
    expect(screen.queryByRole("columnheader", { name: "Auto-approve" })).not.toBeInTheDocument();
  });

  it("marks only the sessions that have it on, once a prompt has been relayed", async () => {
    stubApi(true);
    renderList();

    await screen.findByRole("columnheader", { name: "Auto-approve" });
    const rowOf = (text: string) => screen.getByText(text).closest("tr") as HTMLElement;
    expect(within(rowOf("proj-on")).getByText("On")).toBeInTheDocument();
    expect(within(rowOf("proj-off")).queryByText("On")).not.toBeInTheDocument();
  });
});

describe("the Live list's bg pill", () => {
  const HOVER_TITLE = "Background session, no window";

  function stubKind(kind: string, wide: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: wide,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body =
          url === "/api/live"
            ? { sessions: [{ ...session("a", false), kind }] }
            : { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: false };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
  }

  it("shows the pill with its hover title beside the project name of a bg session", async () => {
    stubKind("bg", true);
    renderList();

    const pill = await screen.findByTitle(HOVER_TITLE);
    expect(pill).toHaveTextContent("bg");
    expect(within(pill.closest("td") as HTMLElement).getByText("proj-a")).toBeInTheDocument();
  });

  it("shows no pill for an interactive session", async () => {
    stubKind("interactive", true);
    renderList();

    await screen.findByText("proj-a");
    expect(screen.queryByTitle(HOVER_TITLE)).not.toBeInTheDocument();
  });

  it("shows no pill for an unknown kind", async () => {
    stubKind("future", true);
    renderList();

    await screen.findByText("proj-a");
    expect(screen.queryByTitle(HOVER_TITLE)).not.toBeInTheDocument();
  });

  it("shows the pill on a card, where the Kind column is hidden", async () => {
    stubKind("bg", false);
    renderList();

    const pill = await screen.findByTitle(HOVER_TITLE);
    expect(pill).toHaveTextContent("bg");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("the Live list's Process ID column", () => {
  function stubPids(extra: Partial<LiveSession>) {
    stubWideViewport();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body =
          url === "/api/live"
            ? { sessions: [{ ...session("a", false), ...extra }] }
            : { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: false };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
  }

  it("shows every process id of a session that two processes run", async () => {
    stubPids({ pid: 4100, pids: [4100, 5200] });
    renderList();

    expect(await screen.findByText("4100, 5200")).toBeInTheDocument();
  });

  it("falls back to the single pid when the server sends no pids", async () => {
    stubPids({ pid: 4100 });
    renderList();

    expect(await screen.findByText("4100")).toBeInTheDocument();
  });
});

describe("the Live list's compact pill", () => {
  function stubCompact(state: LiveSession["compact"], status: LiveSession["status"] = "working") {
    stubWideViewport();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body =
          url === "/api/live"
            ? { sessions: [{ ...session("a", false), compact: state, status }] }
            : { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: false };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
  }
  const grade = (state: "ok" | "should" | "needs") => ({ state, since: "2026-10-19T11:00:00+00:00" });

  it("shows an amber pill for a session that should compact", async () => {
    stubCompact(grade("should"));
    renderList();

    expect(await screen.findByText("Should compact")).toHaveClass("compact-badge-should");
  });

  it("shows a red pill for a session that needs compacting", async () => {
    stubCompact(grade("needs"));
    renderList();

    expect(await screen.findByText("Needs compact")).toHaveClass("compact-badge-needs");
  });

  it("mutes the pill when the session is idle", async () => {
    stubCompact(grade("needs"), "your-turn");
    renderList();

    expect(await screen.findByText("Needs compact")).toHaveClass("compact-badge-idle");
  });

  it.each([["ok" as const], [null]])("shows no pill for %s", async (state) => {
    stubCompact(state === null ? null : grade(state));
    renderList();

    await screen.findByText("proj-a");
    expect(screen.queryByText(/compact$/)).not.toBeInTheDocument();
  });
});

describe("the Live list's status column", () => {
  function stubStatus(over: Partial<LiveSession>) {
    stubWideViewport();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body =
          url === "/api/live"
            ? { sessions: [{ ...session("a", false), ...over }] }
            : { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: false };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
  }

  it("shows Needs you in the status cell and the waiting text in the decision pill, never the raw word", async () => {
    stubStatus({ status: "needs-you", status_label: "Needs decision: Bash", status_raw: "waiting" });
    renderList();

    expect(await screen.findByText("Needs you")).toHaveClass("status-needs-you");
    expect(screen.getByText("Needs decision: Bash")).toHaveClass("pending-badge");
    expect(screen.queryByText("waiting")).not.toBeInTheDocument();
  });

  it("shows a session with background work as working in the background", async () => {
    stubStatus({ status: "working-in-background", status_label: "Working in background", status_raw: "shell" });
    renderList();

    expect(await screen.findByText("Working in background")).toHaveClass("status-working-in-background");
  });

  it("counts up Quiet under a working status", async () => {
    stubStatus({ status: "working", status_label: "Working", status_raw: "busy", quiet_minutes: 32 });
    renderList();

    expect(await screen.findByText("Quiet for 32 min")).toHaveClass("status-quiet");
  });

  it("shows the pending text once, in the pill", async () => {
    stubStatus({
      status: "needs-you",
      status_label: "Needs decision: Bash",
      status_raw: "waiting",
      pending_decision: { tool_name: "Bash" } as LiveSession["pending_decision"],
    });
    renderList();

    await screen.findByText("Needs decision: Bash");
    expect(screen.getAllByText("Needs decision: Bash")).toHaveLength(1);
  });

  it("keeps the pending badge when its text differs from the status label", async () => {
    stubStatus({
      status: "needs-you",
      status_label: "Needs you",
      status_raw: "waiting",
      pending_decision: { tool_name: "Bash" } as LiveSession["pending_decision"],
    });
    renderList();

    expect(await screen.findByText("Needs you")).toBeInTheDocument();
    expect(screen.getByText("Needs decision: Bash")).toHaveClass("pending-badge");
  });

  it("shows no badge when the status could not be read", async () => {
    stubStatus({ status: null, status_label: "sleeping", status_raw: "sleeping" });
    renderList();

    await screen.findByText("proj-a");
    expect(screen.queryByText("sleeping")).not.toBeInTheDocument();
  });
});

describe("the Live list's Follow-ups row", () => {
  function renderAt(narrow: boolean, statuses: string[]) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: !narrow,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const fetchSpy = vi.fn(async (url: string) => {
      const body =
        url === "/api/live"
          ? { sessions: [session("on", false)] }
          : url === "/api/follow-ups"
            ? { follow_ups: statuses.map((status, id) => ({ id, status })) }
            : { refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: false };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <LiveList onSelect={() => undefined} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return fetchSpy;
  }

  it("says how many are waiting on a phone, and opens the list", async () => {
    renderAt(true, [...Array<string>(7).fill("waiting"), "done", "picked-up"]);

    const link = await screen.findByRole("link", { name: /Follow-ups · 7 waiting/ });
    expect(link).toHaveAttribute("href", "/sessions?view=followups");
    expect(link).toHaveAccessibleDescription("Opens your follow-ups.");
  });

  it("shows and says so when none is waiting", async () => {
    renderAt(true, ["done"]);

    expect(await screen.findByRole("link", { name: /Follow-ups · none waiting/ })).toBeInTheDocument();
  });

  it("is not there on a wide screen, which asks for no follow-ups", async () => {
    const fetchSpy = renderAt(false, ["waiting"]);

    await screen.findByText("proj-on");
    expect(screen.queryByRole("link", { name: /Follow-ups/ })).not.toBeInTheDocument();
    expect(fetchSpy.mock.calls.map(([url]) => url)).not.toContain("/api/follow-ups");
  });
});
