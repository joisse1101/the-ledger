import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { startDownload } from "../lib/download";
import type { FilterApiParams } from "../lib/sessionFilters";
import { apiFetch, withQuery } from "./client";
import { deviceAuth } from "./deviceAuth";
import { uploadFile } from "./upload";
import type {
  DecisionAnswer,
  Device,
  DevicesResponse,
  FilesResponse,
  CreatedMcpKey,
  LiveResponse,
  McpKeysResponse,
  Meta,
  OverviewGroupBy,
  OverviewResponse,
  PendingDecisionResponse,
  ProjectInitStatusResponse,
  ProjectReposResponse,
  ProjectsResponse,
  RemoteMode,
  RemoteQr,
  SessionHelpersResponse,
  SessionResponse,
  SessionRunState,
  Settings,
  StartFreshRequest,
  StartTerminalRequest,
  TerminalChangesResponse,
  TerminalFileDiff,
  TerminalHistoryPage,
  TerminalSession,
  TaskOutputResponse,
  TerminalTargetsResponse,
  FlagIssueRequest,
  FlaggedIssue,
  IssueDraft,
  IssueStartRequest,
  IssueStatus,
  IssueWriteRequest,
  TerminalTicket,
  TerminalsResponse,
  TimeRange,
  TranscriptQuery,
  TimelineResponse,
  ProgressReport,
  PullRequestOutcome,
  Checkpoint,
  Handover,
  TranscriptsResponse,
} from "./types";

export const LIVE_POLL_MS = 2000;
export const DECISION_POLL_MS = 1500;
const META_POLL_MS = 60_000; // the server rescans on its own every 10 minutes
const REMOTE_STARTING_POLL_MS = 1000; // Remote mode takes a while to start; watch it closely
// Matches the server's cache (project_repo_service.CACHE_TTL_SECONDS): asking sooner only hits it.
export const PROJECT_REPOS_STALE_MS = 300_000;
export const PAGE_SIZE = 50;
// Walking a session's children reuses a helpers response this fresh instead of asking again.
const HELPERS_STALE_MS = 30_000;
const TERMINALS_POLL_MS = 3000;
export const SESSION_STATE_POLL_MS = 2000; // the transfer dialog watching for a terminal session to end
const DEVICES_POLL_MS = 5000;
export const TASK_OUTPUT_POLL_MS = 3000; // an open task view refreshing the output of a running task
export const END_TASK_TIMEOUT_MS = 10_000; // how long "Ending..." waits for the SDK before it resets
// Matches the server's own default (overview_stats.BUCKET_MINUTES), so an unscoped cache key
// collides with one that named it explicitly.
const DEFAULT_BUCKET_MINUTES = 30;

export const keys = {
  meta: ["meta"] as const,
  live: ["live"] as const,
  transcripts: ["transcripts"] as const,
  timeline: ["timeline"] as const,
  issues: ["issues"] as const,
  session: (id: string) => ["session", id] as const,
  // Always starts ["session-helpers"], so invalidating that covers every session's helpers and totals.
  helpers: (id: string) => ["session-helpers", id] as const,
  pendingDecision: (id: string) => ["pending-decision", id] as const,
  // Always starts ["overview", ...] so invalidating ["overview"] covers every scope and grouping.
  overview: (range: TimeRange, project?: string, groupBy?: OverviewGroupBy, bucketMinutes?: number) =>
    ["overview", range, project ?? null, groupBy ?? "project", bucketMinutes ?? DEFAULT_BUCKET_MINUTES] as const,
  projects: ["projects"] as const,
  projectRepos: ["project-repos"] as const,
  projectInitStatus: ["project-init-status"] as const,
  files: ["files"] as const,
  settings: ["settings"] as const,
  mcpKeys: ["mcp-keys"] as const,
  terminals: ["terminals"] as const,
  terminalTargets: ["terminal-targets"] as const,
  sessionState: (id: string) => ["terminal-session-state", id] as const,
  taskOutput: (sessionId: string, taskId: string) => ["terminal-task-output", sessionId, taskId] as const,
  terminalChanges: (portalId: string) => ["terminal-changes", portalId] as const,
  terminalFileDiff: (portalId: string, path: string) => ["terminal-file-diff", portalId, path] as const,
  devices: ["devices"] as const,
  deviceId: ["device-id"] as const,
};

export function useMeta() {
  return useQuery({
    queryKey: keys.meta,
    queryFn: () => apiFetch<Meta>("/api/meta"),
    refetchInterval: (query) =>
      query.state.data?.remote_mode.state === "starting" ? REMOTE_STARTING_POLL_MS : META_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** Rescan Claude Code's files now, then reload everything derived from them. */
export function useRefresh() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<Pick<Meta, "refreshed_at">>("/api/refresh", { method: "POST" }),
    onSuccess: ({ refreshed_at }) => {
      // The reply is only the new timestamp; the rest of the cached meta (Remote mode, is_local)
      // stays as it was.
      client.setQueryData<Meta>(keys.meta, (meta) => (meta ? { ...meta, refreshed_at } : meta));
      // Not "live": the registry isn't part of the scan.
      for (const key of [keys.transcripts, ["session"], ["session-helpers"], ["overview"], keys.projects]) {
        void client.invalidateQueries({ queryKey: key });
      }
      // The server dropped its repo and init-status caches, so these refetches re-read issue and PR
      // counts from gh and rerun the toolkit's check. Returned, so the refresh stays pending until
      // both settle; neither rejects, so a gh or check failure (null counts, Unknown) doesn't fail
      // the refresh. Only mounted queries are refetched.
      return Promise.all([
        client.invalidateQueries({ queryKey: keys.projectRepos }),
        client.invalidateQueries({ queryKey: keys.projectInitStatus }),
      ]);
    },
  });
}

/** Keeps the first item per session id, so a repeated id from the server never makes a duplicate row.
 *  Module-level so React Query sees the same function every render. */
function dedupeLiveSessions(response: LiveResponse): LiveResponse {
  const seen = new Set<string>();
  const sessions = response.sessions.filter((session) => {
    if (seen.has(session.session_id)) return false;
    seen.add(session.session_id);
    return true;
  });
  return { ...response, sessions };
}

/** The Live list. `auto: false` stops the polling but keeps the last rows; `enabled: false`
 *  (default true) skips the query entirely. */
export function useLive({ auto, enabled = true }: { auto: boolean; enabled?: boolean }) {
  return useQuery({
    queryKey: keys.live,
    enabled,
    queryFn: () => apiFetch<LiveResponse>("/api/live"),
    select: dedupeLiveSessions,
    refetchInterval: auto ? LIVE_POLL_MS : false,
    refetchIntervalInBackground: false, // nothing polls while the tab is hidden
    // Coming back to the tab refetches at once, but only while auto-refresh is on.
    refetchOnWindowFocus: auto ? "always" : false,
  });
}

/** The All list, one page at a time: `fetchNextPage` is "Load more". */
export function useTranscripts(query: TranscriptQuery) {
  const limit = query.limit ?? PAGE_SIZE;
  return useInfiniteQuery({
    queryKey: [...keys.transcripts, query],
    queryFn: ({ pageParam }) =>
      apiFetch<TranscriptsResponse>(
        withQuery("/api/transcripts", {
          q: query.q,
          project: query.project,
          version: query.version,
          branch: query.branch,
          worktree: query.worktree,
          range: query.range,
          months: query.months,
          status: query.status,
          flagged_only: query.flagged_only ? "true" : undefined,
          sort: query.sort,
          dir: query.dir,
          limit,
          offset: pageParam,
        }),
      ),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData, // typing in the search box doesn't blank the list
  });
}

const TIMELINE_POLL_MS = 15_000;

/** The Timeline cards for the shared filters (`GET /api/timeline`), refreshed while the tab is visible. */
export function useTimeline(params: FilterApiParams) {
  return useQuery({
    queryKey: [...keys.timeline, params],
    queryFn: () =>
      apiFetch<TimelineResponse>(
        withQuery("/api/timeline", {
          range: params.range,
          months: params.months,
          project: params.project,
          status: params.status,
          flagged_only: params.flagged_only ? "true" : undefined,
        }),
      ),
    refetchInterval: TIMELINE_POLL_MS,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
}

/** The progress report for the shared filters (`GET /api/progress-report`), with what is still going. */
export function useProgressReport(params: FilterApiParams) {
  return useQuery({
    queryKey: ["progress-report", params],
    queryFn: () =>
      apiFetch<ProgressReport>(
        withQuery("/api/progress-report", {
          range: params.range,
          months: params.months,
          project: params.project,
          status: params.status,
          flagged_only: params.flagged_only ? "true" : undefined,
          include_ongoing: "true",
        }),
      ),
    refetchInterval: TIMELINE_POLL_MS,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
}

/** The pull request of a finished session's branch (`GET /api/sessions/{id}/outcome`); asked for only when `enabled`. */
export function useOutcome(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["outcome", sessionId],
    queryFn: () => apiFetch<{ outcome?: PullRequestOutcome | null }>(`/api/sessions/${encodeURIComponent(sessionId)}/outcome`),
    select: (data) => data.outcome ?? null,
    enabled,
    // The server caches the lookup for 5 minutes (outcome_service.CACHE_TTL_SECONDS).
    staleTime: PROJECT_REPOS_STALE_MS,
  });
}

/** A session's checkpoints, newest first; asked for only while its card shows them. */
export function useCheckpoints(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["checkpoints", sessionId],
    queryFn: () => apiFetch<{ checkpoints: Checkpoint[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoints`),
    select: (data) => data.checkpoints,
    enabled,
  });
}

/** A session's latest handover; asked for only while its card shows it. */
export function useHandover(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["handover", sessionId],
    queryFn: () => apiFetch<Handover>(`/api/sessions/${encodeURIComponent(sessionId)}/handover`),
    enabled,
    retry: false,
  });
}

/** Every flagged issue, newest first, with the sessions linked to each. */
export function useIssues() {
  return useQuery({
    queryKey: keys.issues,
    queryFn: () => apiFetch<{ issues: FlaggedIssue[] }>("/api/issues"),
    select: (data) => data.issues,
    refetchInterval: TERMINALS_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** The number of flagged issues that are not resolved, for the Issues tab. */
export function useOpenIssueCount() {
  return useQuery({
    queryKey: keys.issues,
    queryFn: () => apiFetch<{ issues: FlaggedIssue[] }>("/api/issues"),
    select: (data) => data.issues.filter((issue) => issue.status !== "closed").length,
  });
}

function refreshIssues(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: keys.issues });
  void client.invalidateQueries({ queryKey: keys.timeline });
}

/** Drafts the session prompt and the tracker issue from a note. Local requests only. */
export function useDraftIssue() {
  return useMutation({
    mutationFn: (request: { note: string; session_id?: string }) =>
      apiFetch<IssueDraft>("/api/issues/draft", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(request) }),
  });
}

/** Saves a flag. Local requests only (403 elsewhere). */
export function useFlagIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: FlagIssueRequest) =>
      apiFetch<FlaggedIssue>("/api/issues", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(request) }),
    onSettled: () => refreshIssues(client),
  });
}

/** Marks an issue resolved or open again. */
export function useUpdateIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: IssueStatus }) =>
      apiFetch<FlaggedIssue>(`/api/issues/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ status }) }),
    onSettled: () => refreshIssues(client),
  });
}

/** Starts a new session seeded with a prompt for an issue. Local requests only; 409 at the session limit. */
export function useStartIssueSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...request }: IssueStartRequest & { id: number }) =>
      apiFetch<{ session: TerminalSession & { seeded: boolean }; issue: FlaggedIssue }>(`/api/issues/${id}/start-session`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(request),
      }),
    onSettled: () => {
      refreshIssues(client);
      void client.invalidateQueries({ queryKey: keys.terminals });
      void client.invalidateQueries({ queryKey: keys.live });
    },
  });
}

/** Writes an issue to a repo with the GitHub CLI. Local requests only; 409 when `gh` fails or it was written already. */
export function useWriteIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...request }: IssueWriteRequest & { id: number }) =>
      apiFetch<FlaggedIssue>(`/api/issues/${id}/write`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(request) }),
    onSettled: () => refreshIssues(client),
  });
}

/** One session's recap and token history. Pass `refetchMs` while it is live. */
export function useSession(id: string | null, { refetchMs }: { refetchMs?: number } = {}) {
  return useQuery({
    queryKey: keys.session(id ?? ""),
    queryFn: () => apiFetch<SessionResponse>(`/api/sessions/${encodeURIComponent(id ?? "")}`),
    enabled: id !== null,
    refetchInterval: refetchMs ?? false,
    refetchIntervalInBackground: false,
  });
}

function helpersQuery(id: string) {
  return {
    queryKey: keys.helpers(id),
    queryFn: () => apiFetch<SessionHelpersResponse>(`/api/sessions/${encodeURIComponent(id)}/helpers`),
  };
}

/** A session's subagents (a tree) and child sessions, for expanding a row or the card's Helpers
 *  section. Read from the server's database only, so it never re-parses a transcript.
 *  `enabled: false` waits until the user opens the section. */
export function useSessionHelpers(id: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...helpersQuery(id), enabled });
}

/** The summed cost of every child session below `id`, at any depth. A child's own subagents are not
 *  added: its cost already includes them. `seen` stops a malformed link from looping. */
async function descendantsCost(client: QueryClient, id: string, seen: Set<string>): Promise<number> {
  seen.add(id);
  const { children } = await client.fetchQuery({ ...helpersQuery(id), staleTime: HELPERS_STALE_MS });
  const costs = await Promise.all(
    children
      .filter((child) => !seen.has(child.session_id))
      .map(async (child) => {
        const below = child.child_count > 0 ? await descendantsCost(client, child.session_id, seen) : 0;
        return child.cost + below;
      }),
  );
  return costs.reduce((sum, cost) => sum + cost, 0);
}

/** What a session's child sessions cost in all, for its "Total with children" row. Needs each
 *  child's own children, so it walks them through the same helpers requests the rows use. */
export function useChildSessionsCost(id: string, { enabled }: { enabled: boolean }) {
  const client = useQueryClient();
  return useQuery({
    queryKey: [...keys.helpers(id), "children-cost"] as const,
    queryFn: () => descendantsCost(client, id, new Set()),
    enabled,
  });
}

/** Overview figures for `range`. `project` (a project path) scopes them to that one project;
 *  `groupBy` picks what the donut/bar rows are grouped by (the server defaults to "project");
 *  `bucketMinutes` (30 or 60, server default 30) is the block size of the time-of-day activity. */
export function useOverview(
  range: TimeRange,
  {
    project,
    groupBy,
    bucketMinutes,
  }: { project?: string; groupBy?: OverviewGroupBy; bucketMinutes?: number } = {},
) {
  return useQuery({
    queryKey: keys.overview(range, project, groupBy, bucketMinutes),
    queryFn: () =>
      apiFetch<OverviewResponse>(
        withQuery("/api/overview", { range, project, group_by: groupBy, bucket_minutes: bucketMinutes }),
      ),
    placeholderData: keepPreviousData,
  });
}

export function useProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: () => apiFetch<ProjectsResponse>("/api/projects"),
  });
}

/** Each project's repo link and open issue / PR counts. Slow on the server (it runs git and gh), so
 *  it is its own query: the projects table renders from `useProjects` without waiting on it. */
export function useProjectRepos() {
  return useQuery({
    queryKey: keys.projectRepos,
    queryFn: () => apiFetch<ProjectReposResponse>("/api/projects/repos"),
    staleTime: PROJECT_REPOS_STALE_MS,
  });
}

/** Each project's OpenSpec and docs init status. Its own query, like the repos: the server runs the
 *  toolkit's check once per project and command, so the table never waits on it. */
export function useProjectInitStatus() {
  return useQuery({
    queryKey: keys.projectInitStatus,
    queryFn: () => apiFetch<ProjectInitStatusResponse>("/api/projects/init-status"),
    staleTime: PROJECT_REPOS_STALE_MS,
  });
}

/** Rejects with an ApiError carrying the server's message (409 when the session is live). */
export function useDeleteSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ deleted: string }>(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.transcripts });
      // The deleted session's children become top-level rows, and its parent loses a helper.
      void client.invalidateQueries({ queryKey: ["session-helpers"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
    },
  });
}

export function useDeleteProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (path: string) =>
      apiFetch<{ deleted: string }>(withQuery("/api/projects", { path }), { method: "DELETE" }),
    onSuccess: () => {
      for (const key of [keys.projects, keys.transcripts, ["overview"]]) {
        void client.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/** A live session's oldest pending prompt (null when none, or when this device may not see it -
 *  another device while Remote mode is off). Pass a null `id` to not poll. */
export function usePendingDecision(id: string | null) {
  return useQuery({
    queryKey: keys.pendingDecision(id ?? ""),
    queryFn: () =>
      apiFetch<PendingDecisionResponse>(`/api/sessions/${encodeURIComponent(id ?? "")}/pending-decision`),
    enabled: id !== null,
    refetchInterval: DECISION_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** Answers one prompt, named by `promptId`, so two open at once can't be answered for each other.
 *  Rejects with an ApiError: 409 the prompt is gone (the session already moved on), 403 Remote mode
 *  is off for this device. */
export function useAnswerDecision(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ promptId, answer }: { promptId: string; answer: DecisionAnswer }) =>
      apiFetch<{ answered: string }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/decisions/${encodeURIComponent(promptId)}/answer`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(answer),
        },
      ),
    // Answered or too late, that prompt is gone either way.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.pendingDecision(sessionId) });
      void client.invalidateQueries({ queryKey: keys.live });
    },
  });
}

/** Turns one session's auto-approve on or off. The machine running the app may, and so may a paired
 *  device while Remote mode is on (it goes through `terminalFetch`, which adds the device header);
 *  anything else gets a 403. The row in the cached Live list is updated at once so the switch doesn't
 *  flicker. */
export function useSetAutoApprove(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      deviceAuth.terminalFetch<{ auto_approve: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/auto-approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: ({ auto_approve }) => {
      client.setQueryData<LiveResponse>(keys.live, (live) =>
        live
          ? { ...live, sessions: live.sessions.map((s) => (s.session_id === sessionId ? { ...s, auto_approve } : s)) }
          : live,
      );
    },
    // Approving what was already pending changes the rest of the row too.
    onSettled: () => void client.invalidateQueries({ queryKey: keys.live }),
  });
}

/** Turns Remote mode on or off. Only the machine running the app may; anything else gets a 403. */
export function useSetRemoteMode() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      apiFetch<RemoteMode>("/api/remote-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: (remoteMode) => {
      client.setQueryData<Meta>(keys.meta, (meta) => (meta ? { ...meta, remote_mode: remoteMode } : meta));
    },
  });
}

/** The sign-in code for other devices. Fetched only while `enabled` (the dialog is open), and
 *  dropped from the cache the moment it closes: the code holds the access token. */
export function useRemoteQr(enabled: boolean) {
  return useQuery({
    queryKey: ["remote-qr"] as const,
    queryFn: () => apiFetch<RemoteQr>("/api/remote-mode/qr"),
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}

/** Opens the session's repo in the editor on the machine running the app. */
export function useOpenRepo(id: string) {
  return useMutation({
    mutationFn: () =>
      apiFetch<{ opened: string }>(`/api/sessions/${encodeURIComponent(id)}/open-repo`, { method: "POST" }),
  });
}

/** Brings the VS Code window of a live session to the front on the PC running the app. The server
 *  refuses (403) a remote device and answers 409 when no window could be found. */
export function useFocusTerminal() {
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ focused: string }>(`/api/sessions/${encodeURIComponent(id)}/focus-terminal`, { method: "POST" }),
  });
}

/** The file-drop folder. Only asked for while Remote mode is on: with it off the server refuses. */
export function useFiles(enabled: boolean) {
  return useQuery({
    queryKey: keys.files,
    queryFn: () => apiFetch<FilesResponse>("/api/files"),
    enabled,
    retry: false,
  });
}

/** Uploads one file, reporting progress as a 0-1 fraction; rejects with an ApiError (507 when the
 *  PC's disk is full, 403 when Remote mode has since turned off). */
export function useUploadFile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, onProgress }: { file: File; onProgress: (fraction: number) => void }) =>
      uploadFile(file, onProgress),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.files });
    },
  });
}

/** Local requests only; a remote device gets a 403. */
export function useDeleteFile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiFetch<{ deleted: string }>(`/api/files/${encodeURIComponent(name)}`, { method: "DELETE" }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.files });
    },
  });
}

/** Asks for a single-use link to one file and hands it to the browser to save. The link needs no
 *  token but dies after one use or about a minute, so it is fetched at click time, never kept. */
export function useDownloadFile() {
  return useMutation({
    mutationFn: async (name: string) => {
      const { url } = await apiFetch<{ url: string }>(`/api/files/${encodeURIComponent(name)}/download-link`, {
        method: "POST",
      });
      startDownload(url);
    },
  });
}

/** The settings, for the machine running the app only: another device gets a 403, so ask only while
 *  `enabled` (this device is local). */
export function useSettings(enabled: boolean) {
  return useQuery({
    queryKey: keys.settings,
    queryFn: () => apiFetch<Settings>("/api/settings"),
    enabled,
    retry: false,
  });
}

/** Saves one folder list. The server re-files every session before it answers, so on success
 *  everything derived from sessions is reloaded. */
function useSaveFolderList(field: "worktree_folders" | "scratch_folders") {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (folders: string[]) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: folders }),
      }),
    onSuccess: (settings) => {
      client.setQueryData(keys.settings, settings);
      // Transcripts also hold the filter options (projects, worktrees).
      for (const key of [keys.transcripts, ["session"], ["overview"], keys.projects, keys.live]) {
        void client.invalidateQueries({ queryKey: key });
      }
    },
  });
}

/** Saves the user's worktree folders. Rejects with an ApiError carrying the server's reason
 *  (422 for a folder it won't accept). */
export function useSaveSettings() {
  return useSaveFolderList("worktree_folders");
}

/** Saves the user's scratch folders, the same way. A folder already in the worktree list is
 *  refused with 422 and a reason. */
export function useSaveScratchFolders() {
  return useSaveFolderList("scratch_folders");
}

/** Saves how many projects the desktop widget lists. A display preference only: nothing derived from
 *  sessions changes, so nothing is reloaded. Rejects with an ApiError carrying the server's reason
 *  (422 for a number outside 1 to 10). */
export function useSaveWidgetMaxProjects() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (maxProjects: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ widget: { max_projects: maxProjects } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Saves how many minutes the desktop widget's AFK switch stays on. Like the projects number, a display
 *  preference: nothing is reloaded. Rejects with an ApiError carrying the server's reason (422 for a
 *  value outside 1 to 240 or not a whole number). */
export function useSaveWidgetAfkMinutes() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (afkMinutes: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ widget: { afk_minutes: afkMinutes } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Saves how many minutes of work pass before the desktop widget opens its break window. A display
 *  preference like the others: nothing is reloaded. Rejects with an ApiError carrying the server's reason
 *  (422 for a value outside 1 to 240 or not a whole number). */
export function useSaveWidgetBreakMinutes() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (breakMinutes: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ widget: { break_minutes: breakMinutes } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Saves how many hours Remote mode stays on once it becomes ready. It applies the next time Remote mode
 *  is turned on, so nothing is reloaded. Rejects with an ApiError carrying the server's reason (422 for
 *  a value outside 1 to 24 or not a whole number). */
export function useSaveRemoteDuration() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (durationHours: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remote: { duration_hours: durationHours } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Saves how many portal sessions may run at once. It applies to the next start or resume and ends nothing,
 *  so nothing is reloaded. Rejects with an ApiError carrying the server's reason (422 for a value outside
 *  1 to 10 or not a whole number). */
export function useSaveTerminalMaxSessions() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (maxSessions: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ terminals: { max_sessions: maxSessions } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Saves the minutes of transcript silence before a working session shows Quiet. Rejects with an ApiError
 *  carrying the server's reason (422 for a value outside 1 to 240 or not a whole number). */
export function useSaveQuietMinutes() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (quietMinutes: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_status: { quiet_minutes: quietMinutes } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Saves the hours between the Ledger's checkpoint summaries (1 or 2). Rejects with an ApiError carrying
 *  the server's reason (422 for any other value). */
export function useSaveCheckpointHours() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (hours: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkpoints: { interval_hours: hours } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Saves the minutes a session waits in Your turn before its handover is written. Rejects with an ApiError
 *  carrying the server's reason (422 for a value outside 5 to 240 or not a whole number). */
export function useSaveHandoverMinutes() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (minutes: number) =>
      apiFetch<Settings>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handover: { after_minutes: minutes } }),
      }),
    onSuccess: (settings) => client.setQueryData(keys.settings, settings),
  });
}

/** Asks the Ledger to write a session's handover now, after a failed one. The server refuses (403) a remote
 *  device and answers 409 with the reason when it fails or the session is not waiting for you. */
export function useRetryHandover() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch<Handover>(`/api/sessions/${encodeURIComponent(sessionId)}/handover/retry`, { method: "POST" }),
    onSettled: (_data, _error, sessionId) => {
      void client.invalidateQueries({ queryKey: ["handover", sessionId] });
      void client.invalidateQueries({ queryKey: ["timeline"] });
      void client.invalidateQueries({ queryKey: keys.live });
    },
  });
}

/** Starts a fresh session in the folder a session ran in, seeded with its handover. Local requests only
 *  (403 elsewhere). Resolves to the new portal session, with `seeded` false when the handover could not be sent. */
export function useResumeFromHandover() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch<TerminalSession & { seeded: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/resume-from-handover`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({}),
      }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.terminals });
      void client.invalidateQueries({ queryKey: keys.live });
    },
  });
}

/** Asks the Ledger to write a session's summary now, after a failed one. The server refuses (403) a remote
 *  device and answers 409 when the session has nothing new. The Timeline and the checkpoint list reload after. */
export function useRetryCheckpoint() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch<Checkpoint>(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoints/retry`, { method: "POST" }),
    onSettled: (_data, _error, sessionId) => {
      void client.invalidateQueries({ queryKey: ["checkpoints", sessionId] });
      void client.invalidateQueries({ queryKey: ["timeline"] });
    },
  });
}

/** This copy's MCP keys: name, created and last used, never the value. Local requests only, so pass
 *  `enabled` false for any other device. */
export function useMcpKeys(enabled: boolean) {
  return useQuery({
    queryKey: keys.mcpKeys,
    queryFn: () => apiFetch<McpKeysResponse>("/api/mcp-keys"),
    enabled,
  });
}

/** Creates a key. The reply carries its value once; it goes to the caller only and is never put in
 *  the query cache (only the key list is reloaded). Rejects with an ApiError carrying the server's
 *  reason (422 for an empty or duplicate name). */
export function useCreateMcpKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiFetch<CreatedMcpKey>("/api/mcp-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.mcpKeys }),
  });
}

/** Revokes a key at once: a client using it is refused from its next request. */
export function useRevokeMcpKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ revoked: string }>(`/api/mcp-keys/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.mcpKeys }),
  });
}

/** Opens the widget's personal workouts folder in the file manager on the machine running the app.
 *  Rejects with an ApiError whose message names the folder when it cannot be opened. */
export function useOpenWorkoutsFolder() {
  return useMutation({
    mutationFn: () => apiFetch<{ path: string }>("/api/widget/workouts/open", { method: "POST" }),
  });
}

// ---- Terminals. Their routes need this device's proof when it isn't the PC, so they go through
// `deviceAuth.terminalFetch` (which adds the credential header) instead of `apiFetch` directly.

const JSON_HEADERS = { "Content-Type": "application/json" };

/** The portal sessions, polled while the page is open. `enabled` stays false until this device may ask. */
export function useTerminals(enabled: boolean) {
  return useQuery({
    queryKey: keys.terminals,
    queryFn: () => deviceAuth.terminalFetch<TerminalsResponse>("/api/terminals"),
    enabled,
    retry: false,
    refetchInterval: TERMINALS_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** The folders a session can start in. Asked for only while the picker is open. */
export function useTerminalTargets(enabled: boolean) {
  return useQuery({
    queryKey: keys.terminalTargets,
    queryFn: () => deviceAuth.terminalFetch<TerminalTargetsResponse>("/api/terminals/targets"),
    enabled,
    retry: false,
  });
}

/** Starts a session. The body holds a target id, a mode and, to create a worktree first, its name
 *  and type; never a path (the server turns the id into a folder). Rejects with an ApiError: 409
 *  when the limit of four running sessions is reached, 4xx with git's or the validator's message
 *  when the new worktree is refused. */
export function useStartTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: StartTerminalRequest) =>
      deviceAuth.terminalFetch<TerminalSession>("/api/terminals", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(request),
      }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.terminals });
      void client.invalidateQueries({ queryKey: keys.terminalTargets });
    },
  });
}

/** Resumes a listed session in the folder it ran in. The body is the session id and nothing else. */
export function useResumeTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      deviceAuth.terminalFetch<TerminalSession>("/api/terminals/resume", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ session_id: sessionId }),
      }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.terminals });
      void client.invalidateQueries({ queryKey: keys.live });
    },
  });
}

/** The terminal size Start fresh asks for; the page resizes the real terminal after it opens. */
const START_FRESH_SIZE: StartFreshRequest = { cols: 120, rows: 32 };

/** Starts a new empty session in the project folder of a session whose own folder was removed. The
 *  body is the terminal size and nothing else: the server reads the folder from the session. Rejects
 *  with an ApiError; 422 with reason `folder_missing` when the project folder is gone too. */
export function useStartFreshTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      deviceAuth.terminalFetch<TerminalSession>(`/api/terminals/${encodeURIComponent(id)}/start-fresh`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(START_FRESH_SIZE),
      }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.terminals });
      void client.invalidateQueries({ queryKey: keys.terminalTargets });
    },
  });
}

/** Where a Claude session runs now, polled every two seconds while `sessionId` is set (the transfer
 *  dialog is open) and not at all otherwise. Nothing is cached once the dialog closes. */
export function useSessionRunState(sessionId: string | null) {
  return useQuery({
    queryKey: keys.sessionState(sessionId ?? ""),
    queryFn: () =>
      deviceAuth.terminalFetch<SessionRunState>(
        `/api/terminals/sessions/${encodeURIComponent(sessionId ?? "")}/state`,
      ),
    enabled: sessionId !== null,
    retry: false,
    gcTime: 0,
    refetchInterval: SESSION_STATE_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** Ends a session and every process it started. */
export function useEndTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      deviceAuth.terminalFetch<TerminalSession>(`/api/terminals/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.terminals });
      void client.invalidateQueries({ queryKey: keys.live });
    },
  });
}

/** A single-use ticket for one WebSocket connection. Fetched at connect time, never kept. */
export function fetchTerminalTicket(id: string): Promise<TerminalTicket> {
  return deviceAuth.terminalFetch<TerminalTicket>(`/api/terminals/${encodeURIComponent(id)}/ticket`, {
    method: "POST",
  });
}

/** One page of a session's saved conversation: the newest `limit` entries, or the ones just before
 *  the cursor `before` (a page's `next_before`). */
export function fetchTerminalHistory(id: string, before: number | null, limit: number): Promise<TerminalHistoryPage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (before !== null) params.set("before", String(before));
  return deviceAuth.terminalFetch<TerminalHistoryPage>(`/api/terminals/${encodeURIComponent(id)}/history?${params}`);
}

/** The output of one background task: its file's newest text, or the host's progress lines. Rejects
 *  with an ApiError; 404 when the task or the session is gone. */
export function fetchTaskOutput(sessionId: string, taskId: string): Promise<TaskOutputResponse> {
  return deviceAuth.terminalFetch<TaskOutputResponse>(
    `/api/terminals/${encodeURIComponent(sessionId)}/tasks/${encodeURIComponent(taskId)}/output`,
  );
}

/** The files a session changed since it started. An unavailable answer (200, `available: false`) is
 *  returned as data; a 404 (unknown session) rejects. No polling: the caller refetches when it wants. */
export function useTerminalChanges(portalId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.terminalChanges(portalId),
    queryFn: () =>
      deviceAuth.terminalFetch<TerminalChangesResponse>(`/api/terminals/${encodeURIComponent(portalId)}/changes`),
    enabled,
    retry: false,
  });
}

/** One changed file's diff. `path` is one of the entries of the changed list, URL-encoded here. */
export function useTerminalFileDiff(portalId: string, path: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.terminalFileDiff(portalId, path),
    queryFn: () =>
      deviceAuth.terminalFetch<TerminalFileDiff>(
        `/api/terminals/${encodeURIComponent(portalId)}/changes/diff?path=${encodeURIComponent(path)}`,
      ),
    enabled,
    retry: false,
  });
}

/** Whether this browser holds a paired device identity (the PC's browser never does). */
export function useDeviceId() {
  return useQuery({ queryKey: keys.deviceId, queryFn: () => deviceAuth.deviceId(), staleTime: Infinity });
}

/** Paired devices, and on the PC the pending requests. Another device needs its proof for this. */
export function useDevices(enabled: boolean) {
  return useQuery({
    queryKey: keys.devices,
    queryFn: () => deviceAuth.terminalFetch<DevicesResponse>("/api/devices"),
    enabled,
    retry: false,
    refetchInterval: DEVICES_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

function usePairingAction(action: "approve" | "reject") {
  const client = useQueryClient();
  return useMutation({
    // Local requests only, so no device credential: a plain `apiFetch`.
    mutationFn: (requestId: string) =>
      apiFetch<Device | { rejected: string }>(
        `/api/devices/pair-requests/${encodeURIComponent(requestId)}/${action}`,
        { method: "POST" },
      ),
    onSettled: () => void client.invalidateQueries({ queryKey: keys.devices }),
  });
}

/** The PC approves a pending pairing request. */
export function useApprovePairing() {
  return usePairingAction("approve");
}

/** The PC rejects a pending pairing request. */
export function useRejectPairing() {
  return usePairingAction("reject");
}

/** The PC revokes a device. Its terminal connections close at once; its sessions keep running. */
export function useRevokeDevice() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ revoked: string }>(`/api/devices/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSettled: () => void client.invalidateQueries({ queryKey: keys.devices }),
  });
}

/** This device removes its own pairing, then must pair again to use terminals. */
export function useRemoveThisDevice() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => deviceAuth.removeSelf(),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.deviceId });
      void client.invalidateQueries({ queryKey: keys.devices });
    },
  });
}
