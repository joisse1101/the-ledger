import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { TerminalSession, TerminalTarget } from "../api/types";
import { TerminalsLayout } from "./TerminalsLayout";
import { TerminalsPage } from "./TerminalsPage";

// jsdom has no IndexedDB: an in-memory stand-in for the device key store (nothing paired).
const memory = vi.hoisted(() => {
  let stored: unknown = null;
  return {
    set: (value: unknown) => {
      stored = value;
    },
    storage: {
      load: async () => stored,
      save: async (value: unknown) => {
        stored = value;
      },
      clear: async () => {
        stored = null;
      },
    },
  };
});
vi.mock("../api/deviceStorage", () => ({ indexedDbDeviceStorage: memory.storage }));

const REMOTE_ON = { enabled: true, expires_at: null, state: "ready", step: null, reason: null };
const REMOTE_OFF = { ...REMOTE_ON, enabled: false, state: "off" };

interface World {
  isLocal: boolean;
  remote: typeof REMOTE_ON;
  targets: TerminalTarget[];
  sessions: TerminalSession[];
  startStatus: number;
  calls: { method: string; url: string; body: unknown }[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubServer(world: World) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      world.calls.push({ method, url: input, body });
      if (input === "/api/meta") {
        return json({ refreshed_at: null, is_local: world.isLocal, remote_mode: world.remote });
      }
      if (input === "/api/terminals/targets") return json({ targets: world.targets });
      if (input === "/api/devices") return json({ devices: [{ id: "dev1", name: "Pixel", paired_at: 1, last_seen: 2, sessions: [] }], pending: [] });
      if (input === "/api/terminals" && method === "GET") return json({ sessions: world.sessions });
      if (input === "/api/terminals" && method === "POST") {
        if (world.startStatus === 409) return json({ detail: "the limit of portal sessions is reached: 4" }, 409);
        return json({ ...world.sessions[0], id: "new1" });
      }
      if (method === "DELETE") return json({ ...world.sessions[0], status: "exited" });
      return json({ detail: "unexpected" }, 500);
    }),
  );
}

function renderPage(world: World) {
  stubServer(world);
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/terminals"]}>
        <Routes>
          <Route path="/terminals" element={<TerminalsLayout />}>
            <Route index element={<TerminalsPage />} />
            <Route path="devices" element={<div>devices tab</div>} />
          </Route>
          <Route path="/terminals/:id" element={<div>terminal view</div>} />
          <Route path="/" element={<div>home page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const target = (id: string, label: string): TerminalTarget => ({
  id,
  label,
  kind: "project",
  path: `C:\\${label}`,
  project_path: `C:\\${label}`,
});

const running: TerminalSession = {
  id: "s1",
  target_id: "t1",
  label: "ledger",
  cwd: "C:\\ledger",
  started_at: "2026-11-23T10:00:00",
  started_by: "dev1",
  viewers: 2,
  status: "running",
  exit_code: null,
  ended_at: null,
};
const exited: TerminalSession = { ...running, id: "s2", label: "notes", started_by: "local", viewers: 0, status: "exited", exit_code: 3, ended_at: "2026-11-23T10:30:00" };

let world: World;
beforeEach(() => {
  memory.set(null);
  world = {
    isLocal: true,
    remote: REMOTE_OFF,
    targets: [target("t1", "ledger"), target("t2", "notes")],
    sessions: [running, exited],
    startStatus: 200,
    calls: [],
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("TerminalsPage", () => {
  it("lists the sessions with start time, who started them, viewers and state", async () => {
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Portal sessions" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("ledger");
    expect(first).toHaveTextContent("Started 2026-11-23 10:00:00 by Pixel");
    expect(first).toHaveTextContent("2 viewers");
    expect(first).toHaveTextContent("Running");
    expect(second).toHaveTextContent("by this PC");
    expect(second).toHaveTextContent("0 viewers");
    expect(second).toHaveTextContent("Exited (code 3)");
  });

  it("offers End only on a running session", async () => {
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Portal sessions" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(within(first).getByRole("button", { name: "End" })).toBeInTheDocument();
    expect(within(second).queryByRole("button", { name: "End" })).not.toBeInTheDocument();
  });

  it("starts a session sending only the target id, then opens it", async () => {
    renderPage(world);
    await screen.findByRole("list", { name: "Portal sessions" });
    await waitFor(() => expect(screen.getByRole("option", { name: "notes" })).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Target"), { target: { value: "t2" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await screen.findByText("terminal view");
    const post = world.calls.find((call) => call.method === "POST" && call.url === "/api/terminals");
    expect(post?.body).toEqual({ target_id: "t2" });
  });

  it("shows the limit message when the server answers 409", async () => {
    world.startStatus = 409;
    renderPage(world);
    await waitFor(() => expect(screen.getByRole("option", { name: "ledger" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The limit of four running sessions is reached");
  });

  it("ends a session only after confirmation", async () => {
    renderPage(world);
    const list = await screen.findByRole("list", { name: "Portal sessions" });

    fireEvent.click(within(list).getByRole("button", { name: "End" }));
    expect(world.calls.some((call) => call.method === "DELETE")).toBe(false);

    const confirm = await screen.findByRole("button", { name: "End session", hidden: true });
    fireEvent.click(confirm);

    await waitFor(() => expect(world.calls).toContainEqual({ method: "DELETE", url: "/api/terminals/s1", body: undefined }));
  });

  it("says so when nothing is running", async () => {
    world.sessions = [];
    renderPage(world);

    expect(await screen.findByText("No portal sessions are running.")).toBeInTheDocument();
  });

  it("offers pairing to an unpaired device while Remote mode is on, and asks for nothing", async () => {
    world.isLocal = false;
    world.remote = REMOTE_ON;
    renderPage(world);

    expect(await screen.findByRole("link", { name: "Pair it" })).toHaveAttribute("href", "/terminals/devices");
    expect(world.calls.some((call) => call.url === "/api/terminals")).toBe(false);
  });

  it("sends another device home while Remote mode is off", async () => {
    world.isLocal = false;
    renderPage(world);

    expect(await screen.findByText("home page")).toBeInTheDocument();
  });

  it("is available on the PC with Remote mode off", async () => {
    renderPage(world);

    expect(await screen.findByRole("link", { name: "Devices" })).toHaveAttribute("href", "/terminals/devices");
    expect(screen.queryByText("home page")).not.toBeInTheDocument();
  });
});
