import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys } from "../api/queries";
import { createQueryClient } from "../api/queryClient";
import { SettingsPage } from "./SettingsPage";

const BUILT_IN = { path: ".claude/worktrees", built_in: true };

interface World {
  isLocal: boolean;
  userFolders: string[];
  scratchFolders: string[];
  maxProjects: number;
  afkMinutes: number;
  breakMinutes: number;
  remoteHours: number;
  terminalMaxSessions: number;
  quietMinutes: number;
  checkpointHours: number;
  handoverMinutes: number;
  /** What the fake server answers to Open folder: a path on success, or a failure message. */
  openResult: { path: string } | { detail: string };
  /** Folders the fake server refuses, with its reason. */
  refused: Record<string, string>;
  /** The body of each save, as the server received it. */
  puts: { worktree_folders?: string[]; scratch_folders?: string[]; widget?: { max_projects?: number; afk_minutes?: number; break_minutes?: number }; remote?: { duration_hours?: number }; terminals?: { max_sessions?: number }; session_status?: { quiet_minutes?: number }; checkpoints?: { interval_hours?: number }; handover?: { after_minutes?: number } }[];
  /** How many times the folder was asked to open. */
  opens: number;
  /** The keys the fake server holds. */
  mcpKeys: { id: string; name: string; created_at: string; last_used: string | null }[];
  /** Whether Remote mode is on, and the address the sign-in code data then lists. */
  remoteOn: boolean;
  /** Which copy answers: the key dialog names the server after it. */
  role: "stable" | "dev";
  /** What the copy's release file records; null for a checkout or an unreadable file. */
  version: string | null;
  commit: string | null;
  /** While set, a save waits for it, so a test can look at the pending state. */
  gate: Promise<void> | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function settingsBody(world: World) {
  return {
    worktree_folders: [BUILT_IN, ...world.userFolders.map((path) => ({ path, built_in: false }))],
    scratch_folders: world.scratchFolders.map((path) => ({ path, built_in: false })),
    widget: { max_projects: world.maxProjects, afk_minutes: world.afkMinutes, break_minutes: world.breakMinutes },
    remote: { duration_hours: world.remoteHours },
    terminals: { max_sessions: world.terminalMaxSessions },
    session_status: { quiet_minutes: world.quietMinutes },
    checkpoints: { interval_hours: world.checkpointHours },
    handover: { after_minutes: world.handoverMinutes },
  };
}

function stubServer(world: World) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (input === "/api/meta") {
        return json({
          instance: { role: world.role, version: world.version, commit: world.commit },
          refreshed_at: null,
          is_local: world.isLocal,
          remote_mode: world.remoteOn
            ? { enabled: true, expires_at: null, state: "ready", step: null, reason: null }
            : { enabled: false, expires_at: null, state: "off", step: null, reason: null },
        });
      }
      if (input === "/api/remote-mode/qr") {
        return json({
          svg: "",
          display_url: "https://192.168.1.5:8443",
          expires_at: null,
          addresses: [{ kind: "lan", address: "192.168.1.5", display_url: "https://192.168.1.5:8443", svg: "" }],
        });
      }
      if (input === "/api/mcp-keys" && method === "GET") return json({ keys: world.mcpKeys });
      if (input === "/api/mcp-keys" && method === "POST") {
        const { name } = JSON.parse(String(init?.body)) as { name: string };
        if (world.mcpKeys.some((key) => key.name === name)) {
          return json({ detail: `A key named ${name} already exists.` }, 422);
        }
        const created = { id: `id-${name}`, name, created_at: "2026-05-03T10:00:00Z", last_used: null };
        world.mcpKeys.push(created);
        return json({ ...created, key: "lmk_secretvalue" });
      }
      if (input.startsWith("/api/mcp-keys/") && method === "DELETE") {
        const id = input.slice("/api/mcp-keys/".length);
        world.mcpKeys = world.mcpKeys.filter((key) => key.id !== id);
        return json({ revoked: id });
      }
      if (input === "/api/settings" && method === "GET") {
        return world.isLocal ? json(settingsBody(world)) : json({ detail: "settings require a local request" }, 403);
      }
      if (input === "/api/settings" && method === "PUT") {
        const body = JSON.parse(String(init?.body)) as World["puts"][number];
        world.puts.push(body);
        await world.gate;
        const bad = body.worktree_folders?.find((folder) => folder in world.refused);
        if (bad !== undefined) return json({ detail: world.refused[bad] }, 422);
        const badScratch = body.scratch_folders?.find((folder) => folder in world.refused);
        if (badScratch !== undefined) return json({ detail: world.refused[badScratch] }, 422);
        const maxProjects = body.widget?.max_projects;
        if (maxProjects !== undefined && !(Number.isInteger(maxProjects) && maxProjects >= 1 && maxProjects <= 10)) {
          return json({ detail: "Must be a whole number from 1 to 10." }, 422);
        }
        const breakMinutes = body.widget?.break_minutes;
        if (breakMinutes !== undefined && !(Number.isInteger(breakMinutes) && breakMinutes >= 1 && breakMinutes <= 240)) {
          return json({ detail: "Must be a whole number from 1 to 240." }, 422);
        }
        const afkMinutes = body.widget?.afk_minutes;
        if (afkMinutes !== undefined && !(Number.isInteger(afkMinutes) && afkMinutes >= 1 && afkMinutes <= 240)) {
          return json({ detail: "Must be a whole number from 1 to 240." }, 422);
        }
        const remoteHours = body.remote?.duration_hours;
        if (remoteHours !== undefined && !(Number.isInteger(remoteHours) && remoteHours >= 1 && remoteHours <= 24)) {
          return json({ detail: "Must be a whole number from 1 to 24." }, 422);
        }
        const maxSessions = body.terminals?.max_sessions;
        if (maxSessions !== undefined && !(Number.isInteger(maxSessions) && maxSessions >= 1 && maxSessions <= 10)) {
          return json({ detail: "Must be a whole number from 1 to 10." }, 422);
        }
        const quietMinutes = body.session_status?.quiet_minutes;
        if (quietMinutes !== undefined && !(Number.isInteger(quietMinutes) && quietMinutes >= 1 && quietMinutes <= 240)) {
          return json({ detail: "Must be a whole number from 1 to 240." }, 422);
        }
        if (quietMinutes !== undefined) world.quietMinutes = quietMinutes;
        const checkpointHours = body.checkpoints?.interval_hours;
        if (checkpointHours !== undefined && ![1, 2].includes(checkpointHours)) {
          return json({ detail: "Must be 1 or 2 hours." }, 422);
        }
        if (checkpointHours !== undefined) world.checkpointHours = checkpointHours;
        const handoverMinutes = body.handover?.after_minutes;
        if (handoverMinutes !== undefined && !(Number.isInteger(handoverMinutes) && handoverMinutes >= 5 && handoverMinutes <= 240)) {
          return json({ detail: "Must be a whole number from 5 to 240." }, 422);
        }
        if (handoverMinutes !== undefined) world.handoverMinutes = handoverMinutes;
        if (maxSessions !== undefined) world.terminalMaxSessions = maxSessions;
        if (remoteHours !== undefined) world.remoteHours = remoteHours;
        if (body.worktree_folders) world.userFolders = body.worktree_folders;
        if (body.scratch_folders) world.scratchFolders = body.scratch_folders;
        if (maxProjects !== undefined) world.maxProjects = maxProjects;
        if (afkMinutes !== undefined) world.afkMinutes = afkMinutes;
        if (breakMinutes !== undefined) world.breakMinutes = breakMinutes;
        return json(settingsBody(world));
      }
      if (input === "/api/widget/workouts/open" && method === "POST") {
        world.opens += 1;
        return "path" in world.openResult ? json(world.openResult) : json(world.openResult, 500);
      }
      return json({ detail: "unexpected" }, 500);
    }),
  );
}

function renderPage(world: World, entry = "/settings", client = createQueryClient()) {
  stubServer(world);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/" element={<div>home page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let world: World;
beforeEach(() => {
  world = {
    isLocal: true, userFolders: [], scratchFolders: [".scratch"], maxProjects: 5, afkMinutes: 30,
    breakMinutes: 60,
    quietMinutes: 30,
    checkpointHours: 1,
    handoverMinutes: 20,
    remoteHours: 8,
    terminalMaxSessions: 4,
    openResult: { path: "C:/ledger/widget/workouts/mine" },
    refused: {},
    puts: [],
    opens: 0,
    mcpKeys: [
      { id: "k1", name: "laptop", created_at: "2026-05-01T10:00:00Z", last_used: "2026-05-02T10:00:00Z" },
      { id: "k2", name: "desktop", created_at: "2026-05-01T11:00:00Z", last_used: null },
    ],
    remoteOn: false,
    role: "stable",
    version: null,
    commit: null,
    gate: null,
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("SettingsPage About card", () => {
  async function aboutCard(): Promise<HTMLElement> {
    return await screen.findByRole("region", { name: "About this copy" });
  }

  it("shows the installed release with a v version and a short commit", async () => {
    world.version = "1.0.0";
    world.commit = "4491750abcdef0123";
    renderPage(world);

    const card = await aboutCard();
    expect(within(card).getByText("You are using the installed release.")).toBeInTheDocument();
    expect(within(card).getByText("v1.0.0")).toBeInTheDocument();
    expect(within(card).getByText("4491750")).toBeInTheDocument();
  });

  it("shows a pull-request build version as it is", async () => {
    world.version = "pr-98-425056d";
    world.commit = "425056dffff";
    renderPage(world);

    expect(within(await aboutCard()).getByText("pr-98-425056d")).toBeInTheDocument();
  });

  it("says a source checkout is not versioned", async () => {
    world.role = "dev";
    renderPage(world);

    const card = await aboutCard();
    expect(
      within(card).getByText("You are using a source checkout, not the installed release. It has no version of its own."),
    ).toBeInTheDocument();
    expect(within(card).getByText("Not versioned")).toBeInTheDocument();
    expect(within(card).getByText("None recorded")).toBeInTheDocument();
  });

  it("says the release file is unreadable when the installed copy has no version", async () => {
    renderPage(world);

    const card = await aboutCard();
    expect(
      within(card).getByText("You are using the installed release, but its release file could not be read."),
    ).toBeInTheDocument();
    expect(within(card).getAllByText("Unknown")).toHaveLength(2);
    expect(within(card).getByText("ledger-release.json is unreadable")).toBeInTheDocument();
  });

  it("is the first card and has no button, input or link", async () => {
    renderPage(world);

    const card = await aboutCard();
    const cards = Array.from(card.parentElement?.children ?? []);
    expect(cards[0]).toBe(card);
    expect(within(card).queryByRole("button")).toBeNull();
    expect(within(card).queryByRole("textbox")).toBeNull();
    expect(within(card).queryByRole("spinbutton")).toBeNull();
    expect(within(card).queryByRole("link")).toBeNull();
  });

  it("shows no card while the instance data has not arrived", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/settings"]}>
          <Routes>
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await Promise.resolve();
    expect(screen.queryByText("About this copy")).toBeNull();
    expect(screen.queryByText("Version")).toBeNull();
  });

  it("shows no card when the instance data fails to load", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/settings"]}>
          <Routes>
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText("About this copy")).toBeNull();
    expect(screen.queryByText("Version")).toBeNull();
  });
});

describe("SettingsPage", () => {
  it("lists the built-in folder with no way to remove it", async () => {
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Worktree folders" });
    const row = await within(list).findByText(".claude/worktrees");
    expect(row.closest("li")).toHaveTextContent("Built in");
    expect(within(list).queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });

  it("adds a folder at once and clears the input", async () => {
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Add a folder"), { target: { value: ".trees" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    const list = screen.getByRole("list", { name: "Worktree folders" });
    expect(await within(list).findByText(".trees")).toBeInTheDocument();
    expect(world.puts).toEqual([{ worktree_folders: [".trees"] }]);
    expect(screen.getByLabelText("Add a folder")).toHaveValue("");
  });

  it("keeps the folders already listed when adding another", async () => {
    world.userFolders = [".trees"];
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Add a folder"), { target: { value: "tools/wt" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(world.puts).toEqual([{ worktree_folders: [".trees", "tools/wt"] }]));
  });

  it("removes a folder at once", async () => {
    world.userFolders = [".trees", "tools/wt"];
    renderPage(world);

    fireEvent.click(await screen.findByRole("button", { name: "Remove .trees" }));

    const list = screen.getByRole("list", { name: "Worktree folders" });
    await waitFor(() => expect(within(list).queryByText(".trees")).not.toBeInTheDocument());
    expect(world.puts).toEqual([{ worktree_folders: ["tools/wt"] }]);
    expect(within(list).getByText("tools/wt")).toBeInTheDocument();
  });

  it("shows the server's reason for a rejected folder and keeps the list and the input", async () => {
    world.refused = { "../shared": "'../shared': Must be a path inside the repo, with no '.' or '..' parts." };
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Add a folder"), { target: { value: "../shared" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Must be a path inside the repo");
    expect(screen.getByLabelText("Add a folder")).toHaveValue("../shared");
    const list = screen.getByRole("list", { name: "Worktree folders" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });

  it("lists the default scratch folder with a way to remove it", async () => {
    renderPage(world);

    const list = await screen.findByRole("list", { name: "Scratch folders" });
    expect(await within(list).findByText(".scratch")).toBeInTheDocument();
    expect(within(list).queryByText("Built in")).not.toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Remove .scratch" }));

    await waitFor(() => expect(world.puts).toEqual([{ scratch_folders: [] }]));
    await waitFor(() => expect(within(list).queryByText(".scratch")).not.toBeInTheDocument());
  });

  it("explains scratch folders in plain words", async () => {
    renderPage(world);

    await screen.findByRole("list", { name: "Scratch folders" });
    expect(screen.getByText(/count under that repo's project, shown as 'scratch <name>'/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "About scratch folders" })).toBeInTheDocument();
  });

  it("adds a scratch folder, keeping the ones listed, and clears the input", async () => {
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Add a scratch folder"), { target: { value: "tools/runs" } });
    fireEvent.click(screen.getByRole("button", { name: "Add scratch folder" }));

    const list = screen.getByRole("list", { name: "Scratch folders" });
    expect(await within(list).findByText("tools/runs")).toBeInTheDocument();
    expect(world.puts).toEqual([{ scratch_folders: [".scratch", "tools/runs"] }]);
    expect(screen.getByLabelText("Add a scratch folder")).toHaveValue("");
  });

  it("shows the server's reason for a scratch folder it refuses and keeps the list and the input", async () => {
    world.refused = { ".trees": "'.trees' is already a worktree folder." };
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Add a scratch folder"), { target: { value: ".trees" } });
    fireEvent.click(screen.getByRole("button", { name: "Add scratch folder" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("already a worktree folder");
    expect(screen.getByLabelText("Add a scratch folder")).toHaveValue(".trees");
    const list = screen.getByRole("list", { name: "Scratch folders" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });

  it("shows a pending state while the server re-files sessions", async () => {
    let release: () => void = () => {};
    world.gate = new Promise<void>((resolve) => (release = resolve));
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Add a folder"), { target: { value: ".trees" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Saving");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    release();
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("keeps the long explanations in tooltips beside each heading and label", async () => {
    renderPage(world);

    await screen.findByLabelText("Projects shown (1 to 10)");
    const folders = screen.getByRole("button", { name: "About worktree folders" });
    expect(document.getElementById(folders.getAttribute("aria-describedby")!)).toHaveTextContent(
      "counts toward its repo",
    );
    for (const name of ["About projects shown", "About AFK minutes", "About break minutes", "About remote hours"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("shows the widget's projects-shown number, 5 until set", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Projects shown (1 to 10)");
    await waitFor(() => expect(input).toHaveValue(5));
  });

  it("saves a new number on its own, without touching the folders", async () => {
    world.userFolders = [".trees"];
    renderPage(world);

    const input = await screen.findByLabelText("Projects shown (1 to 10)");
    await waitFor(() => expect(input).toHaveValue(5));
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(world.maxProjects).toBe(3));
    expect(world.puts).toEqual([{ widget: { max_projects: 3 } }]);
    expect(world.userFolders).toEqual([".trees"]);
    await waitFor(() => expect(screen.getByLabelText("Projects shown (1 to 10)")).toHaveValue(3));
  });

  it("shows the server's reason for a rejected number and keeps what was typed", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Projects shown (1 to 10)");
    await waitFor(() => expect(input).toHaveValue(5));
    fireEvent.change(input, { target: { value: "11" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("whole number from 1 to 10");
    expect(screen.getByLabelText("Projects shown (1 to 10)")).toHaveValue(11);
    expect(world.maxProjects).toBe(5);
  });

  it("leaves the number alone when a folder is added", async () => {
    world.maxProjects = 3;
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Add a folder"), { target: { value: ".trees" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(world.puts).toEqual([{ worktree_folders: [".trees"] }]));
    expect(world.maxProjects).toBe(3);
    expect(screen.getByLabelText("Projects shown (1 to 10)")).toHaveValue(3);
  });

  it("shows the AFK minutes, 30 until set", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("AFK minutes (1 to 240)");
    await waitFor(() => expect(input).toHaveValue(30));
  });

  it("saves new AFK minutes on their own, leaving the folders and the projects number", async () => {
    world.userFolders = [".trees"];
    world.maxProjects = 3;
    renderPage(world);

    const input = await screen.findByLabelText("AFK minutes (1 to 240)");
    await waitFor(() => expect(input).toHaveValue(30));
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save AFK minutes" }));

    await waitFor(() => expect(world.afkMinutes).toBe(10));
    expect(world.puts).toEqual([{ widget: { afk_minutes: 10 } }]);
    expect(world.userFolders).toEqual([".trees"]);
    expect(world.maxProjects).toBe(3);
    await waitFor(() => expect(screen.getByLabelText("AFK minutes (1 to 240)")).toHaveValue(10));
  });

  it.each(["0", "241", "7.5"])("shows the server's reason for %s AFK minutes and keeps what was typed", async (typed) => {
    renderPage(world);

    const input = await screen.findByLabelText("AFK minutes (1 to 240)");
    await waitFor(() => expect(input).toHaveValue(30));
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save AFK minutes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("whole number from 1 to 240");
    expect(screen.getByLabelText("AFK minutes (1 to 240)")).toHaveValue(Number(typed));
    expect(world.afkMinutes).toBe(30);
  });

  it("leaves the AFK minutes alone when the projects number is saved", async () => {
    world.afkMinutes = 10;
    renderPage(world);

    const input = await screen.findByLabelText("Projects shown (1 to 10)");
    await waitFor(() => expect(input).toHaveValue(5));
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(world.maxProjects).toBe(3));
    expect(world.puts).toEqual([{ widget: { max_projects: 3 } }]);
    expect(world.afkMinutes).toBe(10);
    expect(screen.getByLabelText("AFK minutes (1 to 240)")).toHaveValue(10);
  });

  it("shows the break minutes, 60 until set", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Break minutes (1 to 240)");
    await waitFor(() => expect(input).toHaveValue(60));
  });

  it("says the widget takes a new break length within about 30 seconds", async () => {
    renderPage(world);

    expect(await screen.findByText(/the widget takes it within about 30 seconds/)).toBeInTheDocument();
  });

  it("saves new break minutes on their own, leaving the other settings", async () => {
    world.userFolders = [".trees"];
    world.maxProjects = 3;
    world.afkMinutes = 10;
    renderPage(world);

    const input = await screen.findByLabelText("Break minutes (1 to 240)");
    await waitFor(() => expect(input).toHaveValue(60));
    fireEvent.change(input, { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save break minutes" }));

    await waitFor(() => expect(world.breakMinutes).toBe(45));
    expect(world.puts).toEqual([{ widget: { break_minutes: 45 } }]);
    expect(world.userFolders).toEqual([".trees"]);
    expect(world.maxProjects).toBe(3);
    expect(world.afkMinutes).toBe(10);
    await waitFor(() => expect(screen.getByLabelText("Break minutes (1 to 240)")).toHaveValue(45));
  });

  it.each(["0", "241", "7.5"])("shows the server's reason for %s break minutes and keeps what was typed", async (typed) => {
    renderPage(world);

    const input = await screen.findByLabelText("Break minutes (1 to 240)");
    await waitFor(() => expect(input).toHaveValue(60));
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save break minutes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("whole number from 1 to 240");
    expect(screen.getByLabelText("Break minutes (1 to 240)")).toHaveValue(Number(typed));
    expect(world.breakMinutes).toBe(60);
  });

  it("shows the Remote mode hours, 8 until set", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Remote hours (1 to 24)");
    await waitFor(() => expect(input).toHaveValue(8));
  });

  it("says a new number applies the next time Remote mode is turned on", async () => {
    renderPage(world);

    await screen.findByLabelText("Remote hours (1 to 24)");
    expect(screen.getByText(/applies the next time Remote mode is turned on/)).toBeInTheDocument();
  });

  it("saves new Remote mode hours on their own, leaving the other settings", async () => {
    world.userFolders = [".trees"];
    world.breakMinutes = 45;
    renderPage(world);

    const input = await screen.findByLabelText("Remote hours (1 to 24)");
    await waitFor(() => expect(input).toHaveValue(8));
    fireEvent.change(input, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save remote hours" }));

    await waitFor(() => expect(world.remoteHours).toBe(2));
    expect(world.puts).toEqual([{ remote: { duration_hours: 2 } }]);
    expect(world.userFolders).toEqual([".trees"]);
    expect(world.breakMinutes).toBe(45);
    await waitFor(() => expect(screen.getByLabelText("Remote hours (1 to 24)")).toHaveValue(2));
  });

  it.each(["0", "25", "1.5"])("shows the server's reason for %s Remote mode hours and keeps the stored number", async (typed) => {
    renderPage(world);

    const input = await screen.findByLabelText("Remote hours (1 to 24)");
    await waitFor(() => expect(input).toHaveValue(8));
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save remote hours" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("whole number from 1 to 24");
    expect(screen.getByLabelText("Remote hours (1 to 24)")).toHaveValue(Number(typed));
    expect(world.remoteHours).toBe(8);
  });

  it("shows 4 sessions running at once when the number was never set, with its tooltip", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Sessions running at once (1 to 10)");
    await waitFor(() => expect(input).toHaveValue(4));
    expect(screen.getByRole("heading", { name: "Terminals" })).toBeInTheDocument();
    expect(input).toHaveAttribute("min", "1");
    expect(input).toHaveAttribute("max", "10");
    const tip = screen.getByRole("button", { name: "About sessions running at once" });
    expect(document.getElementById(tip.getAttribute("aria-describedby")!)).toHaveTextContent(
      "A lower number does not end sessions already running",
    );
    expect(screen.getByText("Default 4. Counts only sessions running inside the Ledger.")).toBeInTheDocument();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings.indexOf("Terminals")).toBe(headings.indexOf("Remote mode") + 1);
  });

  it("scrolls the Terminals section into view when opened at #terminals", async () => {
    const scrolled: (string | null)[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute("id"));
    };
    try {
      renderPage(world, "/settings#terminals");

      expect(await screen.findByLabelText("Sessions running at once (1 to 10)")).toBeInTheDocument();
      await waitFor(() => expect(scrolled).toEqual(["terminals"]));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("scrolls to Terminals when the settings are cached and the meta answer arrives later", async () => {
    const scrolled: (string | null)[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute("id"));
    };
    try {
      const client = createQueryClient();
      client.setQueryData(keys.settings, settingsBody(world));
      renderPage(world, "/settings#terminals", client);

      expect(await screen.findByLabelText("Sessions running at once (1 to 10)")).toBeInTheDocument();
      await waitFor(() => expect(scrolled).toEqual(["terminals"]));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("does not scroll when opened without a fragment", async () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderPage(world);

      expect(await screen.findByLabelText("Sessions running at once (1 to 10)")).toBeInTheDocument();
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("saves 6 sessions running at once on their own, leaving the other settings", async () => {
    world.userFolders = [".trees"];
    renderPage(world);

    const input = await screen.findByLabelText("Sessions running at once (1 to 10)");
    await waitFor(() => expect(input).toHaveValue(4));
    fireEvent.change(input, { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Save sessions running at once" }));

    await waitFor(() => expect(world.terminalMaxSessions).toBe(6));
    expect(world.puts).toEqual([{ terminals: { max_sessions: 6 } }]);
    expect(world.userFolders).toEqual([".trees"]);
    expect(world.remoteHours).toBe(8);
    await waitFor(() => expect(screen.getByLabelText("Sessions running at once (1 to 10)")).toHaveValue(6));
  });

  it.each(["0", "11", "2.5"])("shows the server's reason for %s sessions running at once and keeps the stored number", async (typed) => {
    renderPage(world);

    const input = await screen.findByLabelText("Sessions running at once (1 to 10)");
    await waitFor(() => expect(input).toHaveValue(4));
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save sessions running at once" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("whole number from 1 to 10");
    expect(screen.getByLabelText("Sessions running at once (1 to 10)")).toHaveValue(Number(typed));
    expect(world.terminalMaxSessions).toBe(4);
  });

  it("shows Quiet after as 30 minutes until set, and saves a new number on its own", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Quiet after (1 to 240 minutes)");
    await waitFor(() => expect(input).toHaveValue(30));
    expect(screen.getByRole("heading", { name: "Session status" })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save quiet after" }));

    await waitFor(() => expect(world.quietMinutes).toBe(45));
    expect(world.puts).toEqual([{ session_status: { quiet_minutes: 45 } }]);
  });

  it("shows the checkpoint interval as 1 h, states the plan-usage cost and saves 2 h on its own", async () => {
    renderPage(world);

    expect(await screen.findByRole("heading", { name: "Checkpoints" })).toBeInTheDocument();
    expect(screen.getByText(/counts against your Claude plan usage/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("radio", { name: "1 h" })).toBeChecked());
    fireEvent.click(screen.getByRole("radio", { name: "2 h" }));

    await waitFor(() => expect(world.checkpointHours).toBe(2));
    expect(world.puts).toEqual([{ checkpoints: { interval_hours: 2 } }]);
  });

  it("shows the handover wait as 20, states the plan-usage cost and saves a new value", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Write a handover after (5 to 240 minutes in Your turn)");
    await waitFor(() => expect(input).toHaveValue(20));
    expect(screen.getByText(/Uses your Claude plan: each handover sends the transcript to Sonnet/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save handover after" }));

    await waitFor(() => expect(world.handoverMinutes).toBe(45));
    expect(world.puts).toEqual([{ handover: { after_minutes: 45 } }]);
  });

  it("shows the server's reason for a handover wait that is too short", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Write a handover after (5 to 240 minutes in Your turn)");
    await waitFor(() => expect(input).toHaveValue(20));
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save handover after" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("whole number from 5 to 240");
    expect(world.handoverMinutes).toBe(20);
  });

  it.each(["0", "241", "7.5"])("shows the server's reason for Quiet after %s", async (typed) => {
    renderPage(world);

    const input = await screen.findByLabelText("Quiet after (1 to 240 minutes)");
    await waitFor(() => expect(input).toHaveValue(30));
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save quiet after" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("whole number from 1 to 240");
    expect(world.quietMinutes).toBe(30);
  });

  it("shows the personal folder's path and asks the server to open it", async () => {
    renderPage(world);

    expect(await screen.findByText("widget/workouts/mine")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));

    await waitFor(() => expect(world.opens).toBe(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a message with the folder's path when opening fails", async () => {
    world.openResult = { detail: "Could not open C:/ledger/widget/workouts/mine." };
    renderPage(world);

    fireEvent.click(await screen.findByRole("button", { name: "Open folder" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("C:/ledger/widget/workouts/mine");
  });

  it("sends a device that is not local to the home page without asking for settings", async () => {
    world.isLocal = false;
    renderPage(world);

    expect(await screen.findByText("home page")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map(([input]) => input);
    expect(urls).not.toContain("/api/settings");
  });

  describe("MCP keys", () => {
    it("lists each key with its created time and last used, never for an unused one", async () => {
      renderPage(world);

      const list = await screen.findByRole("list", { name: "MCP keys" });
      const laptop = (await within(list).findByText("laptop")).closest("li");
      const desktop = within(list).getByText("desktop").closest("li");
      expect(laptop).toHaveTextContent("Created 2026-05-01");
      expect(laptop).not.toHaveTextContent("never");
      expect(desktop).toHaveTextContent("Last used never");
    });

    it("refuses an empty name without asking the server", async () => {
      renderPage(world);

      await screen.findByRole("list", { name: "MCP keys" });
      fireEvent.click(screen.getByRole("button", { name: "Create key" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Give the key a name.");
      const posts = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");
      expect(posts).toHaveLength(0);
    });

    it("shows the server's reason for a duplicate name and adds no key", async () => {
      renderPage(world);

      fireEvent.change(await screen.findByLabelText("Key name"), { target: { value: "laptop" } });
      fireEvent.click(screen.getByRole("button", { name: "Create key" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("A key named laptop already exists.");
      expect(world.mcpKeys).toHaveLength(2);
      expect(screen.queryByText("New MCP key")).not.toBeVisible();
    });

    it("shows the new key once, with a copy button, the command with a placeholder address and the notes", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      renderPage(world);

      fireEvent.change(await screen.findByLabelText("Key name"), { target: { value: "phone" } });
      fireEvent.click(screen.getByRole("button", { name: "Create key" }));

      const dialog = await screen.findByRole("dialog", { name: "New MCP key" });
      expect(within(dialog).getByLabelText("Key")).toHaveTextContent("lmk_secretvalue");
      expect(within(dialog).getByLabelText("Command")).toHaveTextContent(
        `claude mcp add --transport http ledger https://<this PC's address>:<gateway port>/api/mcp --header "Authorization: Bearer lmk_secretvalue"`,
      );
      expect(dialog).toHaveTextContent("won't be shown again");
      expect(dialog).toHaveTextContent("Network use needs Remote mode on");
      expect(dialog).toHaveTextContent("trust the gateway's certificate");

      fireEvent.click(within(dialog).getByRole("button", { name: "Copy key" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("lmk_secretvalue"));
      expect(await within(dialog).findByText("Copied")).toBeInTheDocument();
    });

    it("builds the command from the gateway address while Remote mode is on", async () => {
      world.remoteOn = true;
      renderPage(world);

      fireEvent.change(await screen.findByLabelText("Key name"), { target: { value: "phone" } });
      fireEvent.click(screen.getByRole("button", { name: "Create key" }));

      const dialog = await screen.findByRole("dialog", { name: "New MCP key" });
      await waitFor(() =>
        expect(within(dialog).getByLabelText("Command")).toHaveTextContent(
          `claude mcp add --transport http ledger https://192.168.1.5:8443/api/mcp --header "Authorization: Bearer lmk_secretvalue"`,
        ),
      );
    });

    it("names the server ledger-dev in a dev copy's command", async () => {
      world.role = "dev";
      renderPage(world);

      fireEvent.change(await screen.findByLabelText("Key name"), { target: { value: "phone" } });
      fireEvent.click(screen.getByRole("button", { name: "Create key" }));

      const dialog = await screen.findByRole("dialog", { name: "New MCP key" });
      await waitFor(() =>
        expect(within(dialog).getByLabelText("Command")).toHaveTextContent(
          "claude mcp add --transport http ledger-dev https://",
        ),
      );
    });

    it("cannot show the key again once dismissed", async () => {
      renderPage(world);

      fireEvent.change(await screen.findByLabelText("Key name"), { target: { value: "phone" } });
      fireEvent.click(screen.getByRole("button", { name: "Create key" }));
      const dialog = await screen.findByRole("dialog", { name: "New MCP key" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

      await waitFor(() => expect(screen.queryByText(/lmk_secretvalue/)).not.toBeInTheDocument());
      const list = screen.getByRole("list", { name: "MCP keys" });
      expect(await within(list).findByText("phone")).toBeInTheDocument();
      expect(list).not.toHaveTextContent("lmk_");
    });

    it("revokes a key only after the user confirms", async () => {
      renderPage(world);

      fireEvent.click(await screen.findByRole("button", { name: "Revoke laptop" }));

      const dialog = await screen.findByRole("dialog", { name: "Revoke this key?" });
      expect(world.mcpKeys.map((key) => key.name)).toContain("laptop");
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

      await waitFor(() => expect(world.mcpKeys.map((key) => key.name)).toEqual(["desktop"]));
      const list = screen.getByRole("list", { name: "MCP keys" });
      await waitFor(() => expect(within(list).queryByText("laptop")).not.toBeInTheDocument());
    });

    it("keeps the key when the revoke is cancelled", async () => {
      renderPage(world);

      fireEvent.click(await screen.findByRole("button", { name: "Revoke laptop" }));
      const dialog = await screen.findByRole("dialog", { name: "Revoke this key?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(world.mcpKeys).toHaveLength(2);
      expect(within(screen.getByRole("list", { name: "MCP keys" })).getByText("laptop")).toBeInTheDocument();
    });
  });
});
