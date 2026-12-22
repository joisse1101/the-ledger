import { QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "./queryClient";
import { apiFetch } from "./client";
import {
  hasRunningClaudeRun,
  keys,
  LIVE_POLL_MS,
  useClaudeEstimate,
  useStartClaudeRun,
  useAnswerDecision,
  useChildSessionsCost,
  useDeleteProject,
  useCreateMcpKey,
  useLive,
  useMcpKeys,
  useMeta,
  useOpenRepo,
  useOpenWorkoutsFolder,
  useOverview,
  usePendingDecision,
  useProjectRepos,
  useRefresh,
  useRemoteQr,
  useRevokeMcpKey,
  useSaveSettings,
  useSaveWidgetAfkMinutes,
  useSaveRemoteDuration,
  useSaveWidgetBreakMinutes,
  useSaveWidgetMaxProjects,
  useSetAutoApprove,
  useSessionHelpers,
  useSessionMessages,
  useFlagMessage,
  useRemoveMessageFlag,
  useTagFlag,
  useSetRemoteMode,
  useSettings,
  useRepoTargets,
  useTranscripts,
  useNotes,
  useCreateNote,
  useUndoNote,
  useUpdateNote,
  useDueNotes,
  useDoneNote,
  useSnoozeNote,
} from "./queries";
import type { DecisionAnswer, LiveResponse, TimelineCard, TimelineResponse } from "./types";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// Exercises the same QueryObserver configuration useLive() builds, without going
// through React rendering - what's under test is the query client's behavior
// (keeping stale data visible through a failed background refetch), not React's
// commit timing.
function liveObserver(client: ReturnType<typeof createQueryClient>) {
  return new QueryObserver<LiveResponse>(client, {
    queryKey: keys.live,
    queryFn: () => apiFetch<LiveResponse>("/api/live"),
    refetchInterval: LIVE_POLL_MS,
  });
}

describe("the Live query", () => {
  it("keeps the previous data when a refetch's network call fails", async () => {
    const sessions = [{ session_id: "abc" }];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ sessions }))
      // The query client retries a dropped connection once (see queryClient.ts).
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const client = createQueryClient();
    const observer = liveObserver(client);

    // A QueryObserver only fetches once it has a subscriber.
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(observer.getCurrentResult().data?.sessions).toEqual(sessions);

    await observer.refetch();

    expect(observer.getCurrentResult().isError).toBe(true);
    // The failed refetch didn't blank the list: the last good rows are still there.
    expect(observer.getCurrentResult().data?.sessions).toEqual(sessions);

    unsubscribe();
    client.clear();
  });
});

describe("useLive", () => {
  it("returns one session when the response repeats a session id", async () => {
    const first = { session_id: "abc", pid: 1, pids: [1, 2] };
    const repeat = { session_id: "abc", pid: 2, pids: [2] };
    const other = { session_id: "def", pid: 3, pids: [3] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ sessions: [first, repeat, other] })));
    const client = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useLive({ auto: false }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.sessions).toEqual([first, other]);
    client.clear();
  });
});

describe("the session control hooks", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  it("polls a session's pending decision at its own endpoint, and not without an id", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ pending_decision: null }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const idle = renderHook(() => usePendingDecision(null), { wrapper: wrapper(client) });
    expect(idle.result.current.fetchStatus).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();

    const { result } = renderHook(() => usePendingDecision("abc-123"), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/sessions/abc-123/pending-decision");
    client.clear();
  });

  it("answers a prompt at its own id, with a JSON body and the CSRF header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ answered: "p1" }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useAnswerDecision("abc"), { wrapper: wrapper(client) });
    await act(() =>
      result.current.mutateAsync({ promptId: "p1", answer: { decision: "deny", reason: "not that file" } }),
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/abc/decisions/p1/answer");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ decision: "deny", reason: "not that file" });
    expect(init.headers.get("X-Requested-With")).toBe("ledger");
    expect(init.headers.get("Content-Type")).toBe("application/json");
    client.clear();
  });

  const shapes: [string, DecisionAnswer][] = [
    ["approve", { decision: "allow" }],
    [
      "answer a question",
      { decision: "answer", answers: { "Which extras?": ["auth", "logs"], "Which db?": "sqlite" } },
    ],
  ];
  it.each(shapes)("sends the %s shape as is", async (_name, answer) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ answered: "p2" }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useAnswerDecision("abc"), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync({ promptId: "p2", answer }));

    expect(fetchMock.mock.calls[0][0]).toBe("/api/sessions/abc/decisions/p2/answer");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(answer);
    client.clear();
  });

  it("surfaces a 409 from answering as an ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "no pending decision for this session" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const client = createQueryClient();

    const { result } = renderHook(() => useAnswerDecision("abc"), { wrapper: wrapper(client) });
    await expect(
      act(() => result.current.mutateAsync({ promptId: "p1", answer: { decision: "allow" } })),
    ).rejects.toMatchObject({ status: 409 });
    client.clear();
  });

  it("sets Remote mode with a JSON body and puts the reply into the cached meta", async () => {
    const remoteMode = {
      enabled: true,
      expires_at: "2026-09-24T20:00:00+00:00",
      state: "ready",
      step: null,
      reason: null,
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(remoteMode));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    client.setQueryData(keys.meta, {
      refreshed_at: null,
      is_local: true,
      remote_mode: { enabled: false, expires_at: null, state: "off", step: null, reason: null },
    });

    const { result } = renderHook(() => useSetRemoteMode(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync(true));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/remote-mode");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ enabled: true });
    expect(init.headers.get("X-Requested-With")).toBe("ledger");
    expect(client.getQueryData<{ remote_mode: unknown }>(keys.meta)?.remote_mode).toEqual(remoteMode);
    client.clear();
  });

  it("refreshing updates only the timestamp and keeps the rest of the cached meta", async () => {
    // The server answers a refresh with just the new timestamp, not a whole meta.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ refreshed_at: "2026-10-24T22:00:00" })));
    const client = createQueryClient();
    const cached = {
      refreshed_at: "2026-10-24T21:00:00",
      is_local: true,
      remote_mode: { enabled: false, expires_at: null, state: "off", step: null, reason: null },
      relay_hook_seen: false,
    };
    client.setQueryData(keys.meta, cached);

    const { result } = renderHook(() => useRefresh(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync());

    expect(client.getQueryData(keys.meta)).toEqual({ ...cached, refreshed_at: "2026-10-24T22:00:00" });
    client.clear();
  });

  it("refreshing marks the project repos stale so issue and PR counts are fetched again", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ refreshed_at: "2026-10-24T22:00:00" })));
    const client = createQueryClient();
    client.setQueryData(keys.projectRepos, { repos: [] });

    const { result } = renderHook(() => useRefresh(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync());

    expect(client.getQueryState(keys.projectRepos)?.isInvalidated).toBe(true);
    client.clear();
  });

  describe("with the project repos on screen", () => {
    const repoCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
      fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/projects/repos"));

    function watchRepos(client: ReturnType<typeof createQueryClient>) {
      const observer = new QueryObserver(client, {
        queryKey: keys.projectRepos,
        queryFn: () => apiFetch("/api/projects/repos"),
      });
      return observer.subscribe(() => {});
    }

    it("refreshing stays pending until the repos refetch settles", async () => {
      let releaseRepos: () => void = () => {};
      let reposRequests = 0;
      const fetchMock = vi.fn(async (url: string) => {
        if (!url.startsWith("/api/projects/repos")) return jsonResponse({ refreshed_at: "2026-10-24T22:00:00" });
        reposRequests += 1;
        if (reposRequests > 1) await new Promise<void>((resolve) => (releaseRepos = resolve));
        return jsonResponse({ repos: [] });
      });
      vi.stubGlobal("fetch", fetchMock);
      const client = createQueryClient();
      const unsubscribe = watchRepos(client);
      await waitFor(() => expect(reposRequests).toBe(1));

      const { result } = renderHook(() => useRefresh(), { wrapper: wrapper(client) });
      act(() => result.current.mutate());
      await waitFor(() => expect(reposRequests).toBe(2));
      expect(result.current.isPending).toBe(true);

      releaseRepos();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      unsubscribe();
      client.clear();
    });

    it("refreshing still succeeds when the counts could not be read", async () => {
      const fetchMock = vi.fn(async (url: string) =>
        url.startsWith("/api/projects/repos")
          ? jsonResponse({ repos: [{ path: "/app", url: "https://github.com/acme/app", issues: null, prs: null }] })
          : jsonResponse({ refreshed_at: "2026-10-24T22:00:00" }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const client = createQueryClient();
      const unsubscribe = watchRepos(client);
      await waitFor(() => expect(repoCalls(fetchMock)).toHaveLength(1));

      const { result } = renderHook(() => useRefresh(), { wrapper: wrapper(client) });
      await act(() => result.current.mutateAsync());

      expect(result.current.isError).toBe(false);
      expect(repoCalls(fetchMock)).toHaveLength(2);
      unsubscribe();
      client.clear();
    });

    it("refreshing refetches the init statuses and stays pending until they settle", async () => {
      let releaseStatuses: () => void = () => {};
      let statusRequests = 0;
      const fetchMock = vi.fn(async (url: string) => {
        if (!url.startsWith("/api/projects/init-status")) return jsonResponse({ refreshed_at: "2026-10-24T22:00:00" });
        statusRequests += 1;
        if (statusRequests > 1) await new Promise<void>((resolve) => (releaseStatuses = resolve));
        return jsonResponse({ statuses: [] });
      });
      vi.stubGlobal("fetch", fetchMock);
      const client = createQueryClient();
      const observer = new QueryObserver(client, {
        queryKey: keys.projectInitStatus,
        queryFn: () => apiFetch("/api/projects/init-status"),
      });
      const unsubscribe = observer.subscribe(() => {});
      await waitFor(() => expect(statusRequests).toBe(1));

      const { result } = renderHook(() => useRefresh(), { wrapper: wrapper(client) });
      act(() => result.current.mutate());
      await waitFor(() => expect(statusRequests).toBe(2));
      expect(result.current.isPending).toBe(true);

      releaseStatuses();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      unsubscribe();
      client.clear();
    });

    it("refreshing does not request the repos when none are on screen", async () => {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ refreshed_at: "2026-10-24T22:00:00" }));
      vi.stubGlobal("fetch", fetchMock);
      const client = createQueryClient();
      client.setQueryData(keys.projectRepos, { repos: [] });

      const { result } = renderHook(() => useRefresh(), { wrapper: wrapper(client) });
      await act(() => result.current.mutateAsync());

      expect(repoCalls(fetchMock)).toHaveLength(0);
      client.clear();
    });
  });

  it("surfaces a 403 when another device tries to set Remote mode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "switching Remote mode requires a local request" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const client = createQueryClient();

    const { result } = renderHook(() => useSetRemoteMode(), { wrapper: wrapper(client) });
    await expect(act(() => result.current.mutateAsync(true))).rejects.toMatchObject({ status: 403 });
    client.clear();
  });

  it("opens a repo with a bodiless, CSRF-headed POST", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ opened: "abc" }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useOpenRepo("abc"), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync());

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/abc/open-repo");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    expect(init.headers.get("X-Requested-With")).toBe("ledger");
    client.clear();
  });

  it("opens the workouts folder with a bodiless POST and returns its path", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ path: "C:/ledger/widget/workouts/mine" }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useOpenWorkoutsFolder(), { wrapper: wrapper(client) });
    await expect(act(() => result.current.mutateAsync())).resolves.toEqual({ path: "C:/ledger/widget/workouts/mine" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/widget/workouts/open");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    client.clear();
  });

  it("switches a session's auto-approve and refreshes the Live list", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ auto_approve: true }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    client.setQueryData(keys.live, {
      sessions: [
        { session_id: "abc", auto_approve: false },
        { session_id: "other", auto_approve: false },
      ],
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useSetAutoApprove("abc"), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync(true));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/abc/auto-approve");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ enabled: true });
    expect(init.headers.get("X-Requested-With")).toBe("ledger");
    const live = client.getQueryData<{ sessions: { auto_approve: boolean }[] }>(keys.live);
    expect(live?.sessions.map((s) => s.auto_approve)).toEqual([true, false]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.live });
    client.clear();
  });

  it("surfaces the server's 403 message when a remote device tries to switch it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Remote mode is not ready" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const client = createQueryClient();

    const { result } = renderHook(() => useSetAutoApprove("abc"), { wrapper: wrapper(client) });
    await expect(act(() => result.current.mutateAsync(true))).rejects.toMatchObject({
      status: 403,
      message: "Remote mode is not ready",
    });
    client.clear();
  });
});

describe("the overview query", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  it("asks for the range alone by default", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ range: "All time", empty: true }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useOverview("All time"), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(fetchMock.mock.calls[0][0]).toBe("/api/overview?range=All+time");
    client.clear();
  });

  it("carries the project path and grouping to the server", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ range: "Past week", empty: true }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(
      () => useOverview("Past week", { project: "C:\\code\\app", groupBy: "branch" }),
      { wrapper: wrapper(client) },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const params = new URL(fetchMock.mock.calls[0][0], "http://x").searchParams;
    expect(params.get("range")).toBe("Past week");
    expect(params.get("project")).toBe("C:\\code\\app");
    expect(params.get("group_by")).toBe("branch");
    client.clear();
  });

  it("sends the worktree filter and sort to the sessions list", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ items: [], total: 0, options: { projects: [], versions: [], branches: [], worktrees: [] } }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useTranscripts({ worktree: ["fix", "docs"], sort: "worktree" }), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const params = new URL(fetchMock.mock.calls[0][0], "http://x").searchParams;
    expect(params.getAll("worktree")).toEqual(["fix", "docs"]);
    expect(params.get("sort")).toBe("worktree");
    client.clear();
  });

  it("keeps a separate cache entry per project and grouping", () => {
    expect(keys.overview("All time", "/a", "branch")).not.toEqual(keys.overview("All time", "/b", "branch"));
    expect(keys.overview("All time")).not.toEqual(keys.overview("All time", "/a", "branch"));
  });

  it("is refetched when a project is deleted", async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        url.startsWith("/api/overview")
          ? jsonResponse({ range: "All time", empty: true })
          : jsonResponse({ deleted: "/a" }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const overview = renderHook(() => useOverview("All time", { project: "/a", groupBy: "branch" }), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(overview.result.current.isSuccess).toBe(true));
    const before = fetchMock.mock.calls.filter(([url]) => url.startsWith("/api/overview")).length;

    const remove = renderHook(() => useDeleteProject(), { wrapper: wrapper(client) });
    await act(() => remove.result.current.mutateAsync("/a"));

    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => url.startsWith("/api/overview")).length).toBeGreaterThan(before),
    );
    client.clear();
  });
});

describe("Remote mode queries", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }

  const meta = (state: string) =>
    jsonResponse({
      refreshed_at: null,
      is_local: true,
      remote_mode: { enabled: false, expires_at: null, state, step: state === "starting" ? "docker" : null, reason: null },
    });

  it("polls the meta every second while Remote mode is starting", async () => {
    const fetchMock = vi.fn(async () => meta("starting"));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    renderHook(() => useMeta(), { wrapper: wrapper(client) });

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    client.clear();
  });

  it("does not poll fast when Remote mode is off", async () => {
    const fetchMock = vi.fn(async () => meta("off"));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    renderHook(() => useMeta(), { wrapper: wrapper(client) });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it("fetches the sign-in code only while enabled, and does not keep it afterwards", async () => {
    const qr = { svg: "<svg/>", display_url: "https://192.168.1.20:8080", expires_at: null };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(qr));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result, rerender, unmount } = renderHook(({ on }) => useRemoteQr(on), {
      wrapper: wrapper(client),
      initialProps: { on: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();

    rerender({ on: true });
    await waitFor(() => expect(result.current.data).toEqual(qr));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/remote-mode/qr");

    // Closing the dialog unmounts the hook; the token-bearing code must not linger in the cache.
    unmount();
    await waitFor(() => expect(client.getQueryCache().find({ queryKey: ["remote-qr"] })).toBeUndefined());
    client.clear();
  });
});

describe("the settings", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  const saved = {
    widget: { max_projects: 5, afk_minutes: 30, break_minutes: 60 },
    remote: { duration_hours: 8 },
    worktree_folders: [
      { path: ".claude/worktrees", built_in: true },
      { path: ".trees", built_in: false },
    ],
  };

  it("reads the settings from the server", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(saved)));
    const client = createQueryClient();

    const { result } = renderHook(() => useSettings(true), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual(saved);
    client.clear();
  });

  it("does not ask while disabled, as on a device that isn't local", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    renderHook(() => useSettings(false), { wrapper: wrapper(client) });

    expect(fetchMock).not.toHaveBeenCalled();
    client.clear();
  });

  it("saves the folders with a JSON PUT and reloads what is derived from sessions", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(saved));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useSaveSettings(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync([".trees"]));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ worktree_folders: [".trees"] });
    expect(init.headers.get("X-Requested-With")).toBe("ledger");
    expect(client.getQueryData(keys.settings)).toEqual(saved);
    const reloaded = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(reloaded).toEqual(
      expect.arrayContaining([keys.transcripts, ["session"], ["overview"], keys.projects, keys.live]),
    );
    client.clear();
  });

  it("saves the widget's number with a JSON PUT and reloads nothing derived from sessions", async () => {
    const withThree = { ...saved, widget: { max_projects: 3, afk_minutes: 30, break_minutes: 60 } };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(withThree));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useSaveWidgetMaxProjects(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync(3));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ widget: { max_projects: 3 } });
    expect(client.getQueryData(keys.settings)).toEqual(withThree);
    expect(invalidate).not.toHaveBeenCalled();
    client.clear();
  });

  it("saves the AFK minutes with a JSON PUT and reloads nothing derived from sessions", async () => {
    const withTen = { ...saved, widget: { max_projects: 5, afk_minutes: 10, break_minutes: 60 } };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(withTen));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useSaveWidgetAfkMinutes(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync(10));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ widget: { afk_minutes: 10 } });
    expect(client.getQueryData(keys.settings)).toEqual(withTen);
    expect(invalidate).not.toHaveBeenCalled();
    client.clear();
  });

  it("saves the break minutes with a JSON PUT and reloads nothing derived from sessions", async () => {
    const withFortyFive = { ...saved, widget: { max_projects: 5, afk_minutes: 30, break_minutes: 45 } };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(withFortyFive));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useSaveWidgetBreakMinutes(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync(45));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ widget: { break_minutes: 45 } });
    expect(client.getQueryData(keys.settings)).toEqual(withFortyFive);
    expect(invalidate).not.toHaveBeenCalled();
    client.clear();
  });

  it("saves the Remote mode hours with a JSON PUT and refreshes the settings", async () => {
    const withTwo = { ...saved, remote: { duration_hours: 2 } };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(withTwo));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useSaveRemoteDuration(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync(2));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ remote: { duration_hours: 2 } });
    expect(client.getQueryData(keys.settings)).toEqual(withTwo);
    expect(invalidate).not.toHaveBeenCalled();
    client.clear();
  });

  it("surfaces the server's reason when the AFK minutes are refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Must be a whole number from 1 to 240." }), {
          status: 422,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const client = createQueryClient();

    const { result } = renderHook(() => useSaveWidgetAfkMinutes(), { wrapper: wrapper(client) });
    await expect(act(() => result.current.mutateAsync(241))).rejects.toMatchObject({
      status: 422,
      message: "Must be a whole number from 1 to 240.",
    });
    client.clear();
  });

  it("surfaces the server's reason when a folder is refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "'../x': Must be a path inside the repo." }), {
          status: 422,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const client = createQueryClient();

    const { result } = renderHook(() => useSaveSettings(), { wrapper: wrapper(client) });
    await expect(act(() => result.current.mutateAsync(["../x"]))).rejects.toMatchObject({
      status: 422,
      message: "'../x': Must be a path inside the repo.",
    });
    client.clear();
  });
});

describe("the project repos query", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  const repos = {
    repos: [{ path: "/h/alpha", host: "GitHub", url: "https://github.com/acme/alpha", issues: 7, prs: 2 }],
  };

  it("reads each project's repo info from the server", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(repos));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useProjectRepos(), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual(repos);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/projects/repos");
    client.clear();
  });

  it("is not read again by a second mount while it is fresh", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(repos));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const first = renderHook(() => useProjectRepos(), { wrapper: wrapper(client) });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();
    const second = renderHook(() => useProjectRepos(), { wrapper: wrapper(client) });
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    client.clear();
  });
});

describe("the MCP key calls", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  const listed = {
    keys: [
      { id: "k1", name: "laptop", created_at: "2026-05-01T10:00:00Z", last_used: "2026-05-02T10:00:00Z" },
      { id: "k2", name: "desktop", created_at: "2026-05-01T11:00:00Z", last_used: null },
    ],
  };

  it("lists the keys with a plain GET", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(listed));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useMcpKeys(true), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.data).toEqual(listed));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/mcp-keys");
    expect(init.method).toBe("GET");
    client.clear();
  });

  it("asks for nothing while disabled", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(listed));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    renderHook(() => useMcpKeys(false), { wrapper: wrapper(client) });

    expect(fetchMock).not.toHaveBeenCalled();
    client.clear();
  });

  it("creates a key with a JSON body and the CSRF header, returns its value, and keeps it out of the cache", async () => {
    const created = { id: "k3", name: "phone", created_at: "2026-05-03T10:00:00Z", last_used: null, key: "lmk_secret" };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(created));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useCreateMcpKey(), { wrapper: wrapper(client) });
    let value: unknown;
    await act(async () => {
      value = await result.current.mutateAsync("phone");
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/mcp-keys");
    expect(init.method).toBe("POST");
    expect(init.headers.get("X-Requested-With")).toBe("ledger");
    expect(JSON.parse(init.body)).toEqual({ name: "phone" });
    expect(value).toEqual(created);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.mcpKeys });
    expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data))).not.toContain("lmk_secret");
    client.clear();
  });

  it("surfaces the server's reason when the name is refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "A key named phone already exists." }), {
          status: 422,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const client = createQueryClient();

    const { result } = renderHook(() => useCreateMcpKey(), { wrapper: wrapper(client) });
    await expect(act(() => result.current.mutateAsync("phone"))).rejects.toMatchObject({
      status: 422,
      message: "A key named phone already exists.",
    });
    client.clear();
  });

  it("revokes a key with a DELETE at its id, the CSRF header, and reloads the list", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ revoked: "k1" }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useRevokeMcpKey(), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync("k1"));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/mcp-keys/k1");
    expect(init.method).toBe("DELETE");
    expect(init.headers.get("X-Requested-With")).toBe("ledger");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.mcpKeys });
    client.clear();
  });
});

describe("the session helpers queries", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  const helpers = {
    session_id: "mock-parent",
    subagents: [
      {
        agent_id: "mock-agent-a",
        agent_type: "Explore",
        description: "Find the rounding code",
        model: "claude-sonnet-5-5",
        started_at: "2026-12-02T13:12:40Z",
        updated_at: "2026-12-02T13:20:00Z",
        message_count: 4,
        cost: 0.31,
        unpriced_models: [],
        depth: 0,
        children: [],
      },
    ],
    children: [{ session_id: "mock-child", cost: 0.4, child_count: 0 }],
  };

  it("reads a session's helpers from the helpers route", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(helpers));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useSessionHelpers("mock-parent"), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(fetchMock.mock.calls[0][0]).toBe("/api/sessions/mock-parent/helpers");
    expect(result.current.data?.subagents[0].agent_type).toBe("Explore");
    expect(result.current.data?.children[0].session_id).toBe("mock-child");
    client.clear();
  });

  it("does not fetch while disabled", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    renderHook(() => useSessionHelpers("mock-parent", { enabled: false }), { wrapper: wrapper(client) });

    expect(fetchMock).not.toHaveBeenCalled();
    client.clear();
  });

  it("sums child sessions at every depth for the total, without adding subagents", async () => {
    const byUrl: Record<string, unknown> = {
      "/api/sessions/mock-parent/helpers": {
        ...helpers,
        children: [{ session_id: "mock-child", cost: 0.4, child_count: 1 }],
      },
      "/api/sessions/mock-child/helpers": {
        session_id: "mock-child",
        subagents: helpers.subagents,
        children: [{ session_id: "mock-grandchild", cost: 0.1, child_count: 0 }],
      },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => jsonResponse(byUrl[url])));
    const client = createQueryClient();

    const { result } = renderHook(() => useChildSessionsCost("mock-parent", { enabled: true }), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toBeCloseTo(0.5);
    client.clear();
  });
});

describe("the repo targets query", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }

  it("lists the repos from /api/repo-targets once enabled", async () => {
    const targets = [{ id: "t1", label: "alpha", kind: "project", path: "C:\\work\\alpha", project_path: "C:\\work\\alpha" }];
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ targets }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    const { result } = renderHook(() => useRepoTargets(true), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(fetchMock.mock.calls[0][0]).toBe("/api/repo-targets");
    expect(result.current.data?.targets).toEqual(targets);
    client.clear();
  });

  it("asks for nothing while disabled", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();

    renderHook(() => useRepoTargets(false), { wrapper: wrapper(client) });

    expect(fetchMock).not.toHaveBeenCalled();
    client.clear();
  });
});

describe("the Claude run hooks", () => {
  function wrapperFor(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }

  it("asks the estimate route of each action with a POST and no body", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ model: "haiku", input_tokens: 6800, reply_cap_tokens: 300 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useClaudeEstimate(), { wrapper: wrapperFor(createQueryClient()) });

    await act(async () => {
      await result.current.mutateAsync({ sessionId: "mock-1", action: "summarise" });
      await result.current.mutateAsync({ sessionId: "mock-1", action: "handover" });
    });

    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map((c) => c[0])).toEqual([
      "/api/sessions/mock-1/checkpoints/estimate",
      "/api/sessions/mock-1/handover/estimate",
    ]);
    expect(calls.every((c) => c[1].method === "POST" && c[1].body === undefined)).toBe(true);
  });

  it("surfaces an estimate failure as an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "estimate_failed", message: "no" }), { status: 500, headers: { "content-type": "application/json" } })),
    );
    const { result } = renderHook(() => useClaudeEstimate(), { wrapper: wrapperFor(createQueryClient()) });
    await act(async () => {
      await result.current.mutateAsync({ sessionId: "mock-1", action: "handover" }).catch(() => {});
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("starts a run with confirmed true on the run route, then reloads the Timeline", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ run: { action: "handover", state: "running", model: "sonnet" } }), { status: 202, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useStartClaudeRun(), { wrapper: wrapperFor(client) });

    await act(async () => {
      await result.current.mutateAsync({ sessionId: "mock-1", action: "handover" });
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sessions/mock-1/handover/write");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ confirmed: true });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["timeline"] });
  });

  it("uses the summarise route for a summary run", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ run: {} }), { status: 202, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useStartClaudeRun(), { wrapper: wrapperFor(createQueryClient()) });
    await act(async () => {
      await result.current.mutateAsync({ sessionId: "mock-1", action: "summarise" });
    });
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("/api/sessions/mock-1/checkpoints/summarise");
  });

  it("polls only while a card has a run in flight", () => {
    const withRun = (state: "running" | "done") =>
      ({
        cards: [{ claude: { run: { action: "handover", state, model: "sonnet" } } } as unknown as TimelineCard],
      }) as TimelineResponse;
    expect(hasRunningClaudeRun(withRun("running"))).toBe(true);
    expect(hasRunningClaudeRun(withRun("done"))).toBe(false);
    expect(hasRunningClaudeRun(undefined)).toBe(false);
  });
});

describe("message flag hooks", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }

  const sent = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(([url, init]) => ({ url: url as string, method: (init as RequestInit | undefined)?.method ?? "GET", body: (init as RequestInit | undefined)?.body }));

  it("pages a session's messages by next_offset, starting where it is told to", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
      return jsonResponse(
        offset === 200
          ? { messages: [], offset, next_offset: 337, has_more: true }
          : { messages: [], offset, next_offset: offset + 12, has_more: false },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useSessionMessages("mock-1", 200), { wrapper: wrapper(createQueryClient()) });

    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(sent(fetchMock).map((call) => call.url)).toEqual([
      "/api/sessions/mock-1/messages?offset=200&limit=100",
      "/api/sessions/mock-1/messages?offset=337&limit=100",
    ]);
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  });

  it("does not ask without a session id", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useSessionMessages(null), { wrapper: wrapper(createQueryClient()) });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("flags a message with a POST and refreshes the messages, the timeline and the issues", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ flag: { id: 1 }, issue: null }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useFlagMessage(), { wrapper: wrapper(client) });

    await act(async () => {
      await result.current.mutateAsync({ sessionId: "mock-1", index: 4, ending: "bookmark", note: "n" });
    });

    const call = sent(fetchMock)[0];
    expect(call.url).toBe("/api/sessions/mock-1/message-flags");
    expect(call.method).toBe("POST");
    expect(JSON.parse(call.body as string)).toEqual({ index: 4, ending: "bookmark", note: "n" });
    const keysInvalidated = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: readonly unknown[] }).queryKey[0]);
    expect(keysInvalidated).toEqual(expect.arrayContaining(["session-messages", "timeline", "issues"]));
  });

  it("removes a flag with a DELETE and refreshes the timeline and issues", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ deleted: 5 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRemoveMessageFlag(), { wrapper: wrapper(client) });

    await act(async () => {
      await result.current.mutateAsync(5);
    });

    expect(sent(fetchMock)[0]).toMatchObject({ url: "/api/message-flags/5", method: "DELETE" });
    const keysInvalidated = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: readonly unknown[] }).queryKey[0]);
    expect(keysInvalidated).toEqual(expect.arrayContaining(["session-messages", "timeline", "issues"]));
  });

  it("tags a flag to an issue with a PUT, and untags it with a DELETE", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ flag: { id: 5 } }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useTagFlag(), { wrapper: wrapper(client) });

    await act(async () => {
      await result.current.mutateAsync({ flagId: 5, issueId: 9, evidenceNote: "same port" });
      await result.current.mutateAsync({ flagId: 5, issueId: null });
    });

    const calls = sent(fetchMock);
    expect(calls[0]).toMatchObject({ url: "/api/message-flags/5/issue", method: "PUT" });
    expect(JSON.parse(calls[0].body as string)).toEqual({ issue_id: 9, evidence_note: "same port" });
    expect(calls[1]).toMatchObject({ url: "/api/message-flags/5/issue", method: "DELETE" });
    const keysInvalidated = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: readonly unknown[] }).queryKey[0]);
    expect(keysInvalidated).toEqual(expect.arrayContaining(["session-messages", "timeline", "issues"]));
  });
});

describe("note hooks", () => {
  function wrapper(client: ReturnType<typeof createQueryClient>) {
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }

  const sent = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(([url, init]) => ({ url: url as string, method: (init as RequestInit | undefined)?.method ?? "GET", body: (init as RequestInit | undefined)?.body }));

  const NOTE = { id: 3, kind: "thought", text: "t", session_id: null, issue_id: null, next_action: "", remind_at: null, done_at: null, created_at: "", updated_at: "" };
  const refreshed = (invalidate: { mock: { calls: unknown[][] } }) =>
    invalidate.mock.calls.map(([filters]) => (filters as { queryKey: readonly unknown[] }).queryKey[0]);

  it("lists notes filtered by session and issue, and the due ones", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ notes: [NOTE] }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const all = renderHook(() => useNotes({ sessionId: "mock-1", issueId: 4 }), { wrapper: wrapper(client) });
    const due = renderHook(() => useDueNotes(), { wrapper: wrapper(client) });
    await waitFor(() => expect(all.result.current.data).toHaveLength(1));
    await waitFor(() => expect(due.result.current.data).toHaveLength(1));
    const urls = sent(fetchMock).map((call) => call.url);
    expect(urls).toContain("/api/notes?session_id=mock-1&issue_id=4");
    expect(urls).toContain("/api/notes/due");
  });

  it("creates a note with a POST and refreshes notes, the timeline and issues", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ note: NOTE }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateNote(), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.mutateAsync({ text: "t", kind: "log", remind_on: "2026-12-16" });
    });
    const call = sent(fetchMock)[0];
    expect(call).toMatchObject({ url: "/api/notes", method: "POST" });
    expect(JSON.parse(call.body as string)).toEqual({ text: "t", kind: "log", remind_on: "2026-12-16" });
    expect(refreshed(invalidate)).toEqual(expect.arrayContaining(["notes", "timeline", "issues"]));
  });

  it("undoes, finishes and snoozes a note and refreshes the same keys", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ note: NOTE, deleted: 3 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const undo = renderHook(() => useUndoNote(), { wrapper: wrapper(client) });
    const done = renderHook(() => useDoneNote(), { wrapper: wrapper(client) });
    const snooze = renderHook(() => useSnoozeNote(), { wrapper: wrapper(client) });
    await act(async () => {
      await undo.result.current.mutateAsync(3);
      await done.result.current.mutateAsync(3);
      await snooze.result.current.mutateAsync({ id: 3, until: "tomorrow" });
    });
    const calls = sent(fetchMock);
    expect(calls[0]).toMatchObject({ url: "/api/notes/3", method: "DELETE" });
    expect(calls[1]).toMatchObject({ url: "/api/notes/3/done", method: "POST" });
    expect(calls[2]).toMatchObject({ url: "/api/notes/3/snooze", method: "POST" });
    expect(JSON.parse(calls[2].body as string)).toEqual({ until: "tomorrow" });
    expect(refreshed(invalidate)).toEqual(expect.arrayContaining(["notes", "timeline", "issues"]));
  });

  it("edits a note with a PATCH of only the keys given and refreshes the same keys", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ note: NOTE }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useUpdateNote(), { wrapper: wrapper(client) });
    await act(async () => {
      await result.current.mutateAsync({ id: 3, next_action: "call", remind_on: null });
    });
    const call = sent(fetchMock)[0];
    expect(call).toMatchObject({ url: "/api/notes/3", method: "PATCH" });
    expect(JSON.parse(call.body as string)).toEqual({ next_action: "call", remind_on: null });
    expect(refreshed(invalidate)).toEqual(expect.arrayContaining(["notes", "timeline", "issues"]));
  });
});
