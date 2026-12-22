import {
  keepPreviousData,
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { startDownload } from "../lib/download";
import type { FilterApiParams } from "../lib/sessionFilters";
import { apiFetch, withQuery } from "./client";
import { uploadFile } from "./upload";
import type {
  DecisionAnswer,
  FilesResponse,
  CreatedMcpKey,
  LiveResponse,
  LiveStatus,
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
  Settings,
  RepoTargetsResponse,
  Note,
  NoteChanges,
  NoteRequest,
  FlagIssueRequest,
  MessageFlagRequest,
  MessageFlagResult,
  SessionMessagesPage,
  FlaggedIssue,
  IssueDraft,
  IssueStatus,
  IssueWriteRequest,
  TimeRange,
  TranscriptQuery,
  TimelineResponse,
  ProgressReport,
  ReportEstimate,
  ReportRun,
  PullRequestOutcome,
  Checkpoint,
  CheckpointFlag,
  CheckpointFlagRequest,
  ClaudeAction,
  ClaudeEstimate,
  ClaudeRun,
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
const ISSUES_POLL_MS = 3000;
export const MESSAGES_PAGE_SIZE = 100;
// Matches the server's own default (overview_stats.BUCKET_MINUTES), so an unscoped cache key
// collides with one that named it explicitly.
const DEFAULT_BUCKET_MINUTES = 30;

/** Where a session ran and how it stands, as the lists the user already loaded show it. */
export interface SessionOrigin {
  project: string;
  branch: string;
  status?: LiveStatus | null;
  status_label: string;
  quiet_minutes?: number | null;
}

/** The session's project, branch and status from a Timeline, Live or All list already in the cache;
 *  undefined when none holds it. Reads the cache only: it asks the server for nothing. */
export function useSessionOrigin(sessionId: string): SessionOrigin | undefined {
  const client = useQueryClient();
  const fromCards = client.getQueriesData<TimelineResponse>({ queryKey: ["timeline"] });
  for (const [, data] of fromCards) {
    const card = data?.cards?.find((c) => c.session_id === sessionId);
    if (card) return { project: card.project, branch: card.git_branch ?? "", status: card.status, status_label: card.status_label };
  }
  const liveSession = client.getQueryData<LiveResponse>(["live"])?.sessions.find((s) => s.session_id === sessionId);
  if (liveSession) {
    return { project: liveSession.project, branch: liveSession.git_branch, status: liveSession.status, status_label: liveSession.status_label, quiet_minutes: liveSession.quiet_minutes };
  }
  const fromRows = client.getQueriesData<InfiniteData<TranscriptsResponse>>({ queryKey: ["transcripts"] });
  for (const [, data] of fromRows) {
    const row = data?.pages?.flatMap((page) => page.items).find((item) => item.session_id === sessionId);
    if (row) return { project: row.project, branch: row.git_branch, status: row.status, status_label: row.status_label ?? "", quiet_minutes: row.quiet_minutes };
  }
  return undefined;
}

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
  repoTargets: ["repo-targets"] as const,
  // Always starts ["session-messages"], so one invalidation covers every session's pages.
  messages: (id: string, startOffset: number) => ["session-messages", id, startOffset] as const,
  checkpointFlags: (id: string) => ["checkpoint-flags", id] as const,
  // Always starts ["notes"], so one invalidation covers the due list and every filtered list.
  notes: (sessionId?: string, issueId?: number) => ["notes", sessionId ?? null, issueId ?? null] as const,
  dueNotes: ["notes", "due"] as const,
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
const CLAUDE_RUN_POLL_MS = 2_000;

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
    // A run in flight is polled every 2 s so Running turns into Done or Failed promptly.
    refetchInterval: (query) => (hasRunningClaudeRun(query.state.data) ? CLAUDE_RUN_POLL_MS : TIMELINE_POLL_MS),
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
    // A batch in flight is polled every 2 s so Running k of N moves and turns into Done promptly.
    refetchInterval: (query) => (query.state.data?.run?.state === "running" ? CLAUDE_RUN_POLL_MS : TIMELINE_POLL_MS),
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
export function useHandover(sessionId: string, enabled: boolean, file = "") {
  return useQuery({
    queryKey: ["handover", sessionId, file],
    queryFn: () =>
      apiFetch<Handover>(
        `/api/sessions/${encodeURIComponent(sessionId)}/handover${file ? `?file=${encodeURIComponent(file)}` : ""}`,
      ),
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
    refetchInterval: ISSUES_POLL_MS,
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
    mutationFn: (request: { note: string; session_id?: string; message_index?: number }) =>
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

/** A session's messages, a page at a time. `startOffset` is where the first page starts (a deep link starts
 *  at the page holding its message); `fetchNextPage` follows each page's `next_offset`. */
export function useSessionMessages(id: string | null, startOffset = 0) {
  return useInfiniteQuery({
    queryKey: keys.messages(id ?? "", startOffset),
    queryFn: ({ pageParam }) =>
      apiFetch<SessionMessagesPage>(
        `/api/sessions/${encodeURIComponent(id ?? "")}/messages?offset=${pageParam}&limit=${MESSAGES_PAGE_SIZE}`,
      ),
    initialPageParam: startOffset,
    getNextPageParam: (last) => (last.has_more ? last.next_offset : undefined),
    enabled: id !== null,
    retry: false,
  });
}

function refreshMessageFlags(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: ["session-messages"] });
  refreshIssues(client);
}

/** Flags one message. Local requests only; 409 when it is already flagged or the issue could not be created. */
export function useFlagMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, ...request }: MessageFlagRequest & { sessionId: string }) =>
      apiFetch<MessageFlagResult>(`/api/sessions/${encodeURIComponent(sessionId)}/message-flags`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(request),
      }),
    onSuccess: () => refreshMessageFlags(client),
  });
}

/** Removes a message flag. Its issue stays. */
export function useRemoveMessageFlag() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (flagId: number) => apiFetch<{ deleted: number }>(`/api/message-flags/${flagId}`, { method: "DELETE" }),
    onSuccess: () => refreshMessageFlags(client),
  });
}

/** Makes a flag evidence for an existing issue (or moves it), or with `issueId: null` takes it out again. */
export function useTagFlag() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ flagId, issueId, evidenceNote }: { flagId: number; issueId: number | null; evidenceNote?: string }) =>
      issueId === null
        ? apiFetch<unknown>(`/api/message-flags/${flagId}/issue`, { method: "DELETE" })
        : apiFetch<unknown>(`/api/message-flags/${flagId}/issue`, {
            method: "PUT",
            headers: JSON_HEADERS,
            body: JSON.stringify({ issue_id: issueId, evidence_note: evidenceNote }),
          }),
    onSuccess: () => refreshMessageFlags(client),
  });
}

/** The flags on a session's checkpoint history rows; asked for only while the history is shown. */
export function useCheckpointFlags(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.checkpointFlags(sessionId),
    queryFn: () => apiFetch<{ flags: CheckpointFlag[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoint-flags`),
    select: (data) => data.flags,
    enabled,
  });
}

function refreshCheckpointFlags(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: ["checkpoint-flags"] });
  refreshIssues(client);
}

/** Flags one checkpoint history row. Local requests only; 409 when the row is already flagged, 422 for a long note. */
export function useFlagCheckpoint() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, ...request }: CheckpointFlagRequest & { sessionId: string }) =>
      apiFetch<{ flag: CheckpointFlag }>(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoint-flags`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(request),
      }).then((result) => result.flag),
    onSuccess: () => refreshCheckpointFlags(client),
  });
}

/** Changes the note of a checkpoint flag. */
export function useEditCheckpointNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ flagId, note }: { flagId: number; note: string }) =>
      apiFetch<{ flag: CheckpointFlag }>(`/api/checkpoint-flags/${flagId}`, {
        method: "PATCH",
        headers: JSON_HEADERS,
        body: JSON.stringify({ note }),
      }).then((result) => result.flag),
    onSuccess: () => refreshCheckpointFlags(client),
  });
}

/** Removes a checkpoint flag and, with it, its evidence. Its issue stays. */
export function useRemoveCheckpointFlag() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (flagId: number) => apiFetch<{ deleted: number }>(`/api/checkpoint-flags/${flagId}`, { method: "DELETE" }),
    onSuccess: () => refreshCheckpointFlags(client),
  });
}

/** Makes a checkpoint flag evidence for an existing issue (or moves it), or with `issueId: null` takes it out again. */
export function useTagCheckpointFlag() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ flagId, issueId, evidenceNote }: { flagId: number; issueId: number | null; evidenceNote?: string }) =>
      issueId === null
        ? apiFetch<unknown>(`/api/checkpoint-flags/${flagId}/issue`, { method: "DELETE" })
        : apiFetch<unknown>(`/api/checkpoint-flags/${flagId}/issue`, {
            method: "PUT",
            headers: JSON_HEADERS,
            body: JSON.stringify({ issue_id: issueId, evidence_note: evidenceNote }),
          }),
    onSuccess: () => refreshCheckpointFlags(client),
  });
}

/** Opens a new issue from a checkpoint flag (no tracker is called) with the flag as its first evidence. */
export function useRaiseCheckpointIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ flagId, title }: { flagId: number; title: string }) =>
      apiFetch<{ flag: CheckpointFlag; issue: FlaggedIssue }>(`/api/checkpoint-flags/${flagId}/raise-issue`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ title }),
      }),
    onSuccess: () => refreshCheckpointFlags(client),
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

/** Reopens a resolved issue: it returns to the status it had before. Local requests only. */
export function useReopenIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<FlaggedIssue>(`/api/issues/${id}/reopen`, { method: "POST" }),
    onSettled: () => refreshIssues(client),
  });
}

/** Links a session to a handover issue by hand; 404 when it was deleted meanwhile, 409 when already linked. */
export function useLinkSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, sessionId }: { id: number; sessionId: string }) =>
      apiFetch<FlaggedIssue>(`/api/issues/${id}/sessions`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ session_id: sessionId, role: "working" }),
      }),
    onSettled: () => {
      refreshIssues(client);
      void client.invalidateQueries({ queryKey: ["timeline"] });
    },
  });
}

/** Removes a link made by hand from a handover issue's trace. */
export function useRemoveLink() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, eventId }: { id: number; eventId: number }) =>
      apiFetch<FlaggedIssue>(`/api/issues/${id}/events/${eventId}`, { method: "DELETE" }),
    onSettled: () => {
      refreshIssues(client);
      void client.invalidateQueries({ queryKey: ["timeline"] });
    },
  });
}

/** Creates the issue of a session's latest handover again, after "The issue could not be created". */
export function useRetryHandoverIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch<{ issue: { id: number; title: string; status: IssueStatus } }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/handover/issue`,
        { method: "POST" },
      ),
    onSettled: (_data, _error, sessionId) => {
      refreshIssues(client);
      void client.invalidateQueries({ queryKey: ["timeline"] });
      void client.invalidateQueries({ queryKey: ["handover", sessionId] });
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

/** Turns one session's auto-approve on or off. Only the machine running the app may; anything else
 *  gets a 403. The row in the cached Live list is updated at once so the switch doesn't
 *  flicker. */
export function useSetAutoApprove(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      apiFetch<{ auto_approve: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/auto-approve`, {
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

/** The route pair of each Claude action: the estimate and the confirmed run. */
const CLAUDE_ROUTES: Record<ClaudeAction, { estimate: string; run: string }> = {
  summarise: { estimate: "checkpoints/estimate", run: "checkpoints/summarise" },
  handover: { estimate: "handover/estimate", run: "handover/write" },
};

function claudePath(sessionId: string, route: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/${route}`;
}

/** Whether any card on the Timeline has a Claude run in flight (so the page polls faster). */
export function hasRunningClaudeRun(data: TimelineResponse | undefined): boolean {
  return data?.cards.some((card) => card.claude?.run?.state === "running") ?? false;
}

/** Works out what a Claude action would send, without calling Claude (`POST .../estimate`). Rejects with an
 *  ApiError: 403 for another device, 409 with the reason for a status that turns the action off, and 500
 *  `estimate_failed` when the transcript could not be read. */
export function useClaudeEstimate() {
  return useMutation({
    mutationFn: ({ sessionId, action }: { sessionId: string; action: ClaudeAction }) =>
      apiFetch<ClaudeEstimate>(claudePath(sessionId, CLAUDE_ROUTES[action].estimate), { method: "POST" }),
  });
}

/** Starts a confirmed Claude run (`POST .../summarise` or `.../handover/write`, 202). The run continues on
 *  the server; the Timeline is reloaded before the mutation settles, so the card already shows Running. */
export function useStartClaudeRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, action }: { sessionId: string; action: ClaudeAction }) =>
      apiFetch<{ run: ClaudeRun }>(claudePath(sessionId, CLAUDE_ROUTES[action].run), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["timeline"] }),
  });
}

/** The report's range filters as the two Summarise missing notes routes take them, plus the ids Retry failed ones narrows to. */
export interface ReportRunRequest {
  params: FilterApiParams;
  sessionIds?: string[];
}

function reportRunBody({ params, sessionIds }: ReportRunRequest): Record<string, unknown> {
  return { ...params, ...(sessionIds ? { session_ids: sessionIds } : {}) };
}

/** Works out one combined estimate for the sessions a press would summarise, without calling Claude. */
export function useReportEstimate() {
  return useMutation({
    mutationFn: (request: ReportRunRequest) =>
      apiFetch<ReportEstimate>("/api/progress-report/summarise-missing/estimate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reportRunBody(request)),
      }),
  });
}

/** Starts the confirmed batch (202). The report is reloaded before the mutation settles, so it already shows Running. */
export function useStartReportRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: ReportRunRequest) =>
      apiFetch<{ run: ReportRun }>("/api/progress-report/summarise-missing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...reportRunBody(request), confirmed: true }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["progress-report"] }),
  });
}

/** Reloads what a finished batch changed: the Timeline cards and their checkpoints. */
export function useRefreshAfterReportRun() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ["checkpoints"] });
    void client.invalidateQueries({ queryKey: ["timeline"] });
    void client.invalidateQueries({ queryKey: keys.live });
  };
}

/** Reloads what a finished run changed: the checkpoint list, the handover and the Timeline. */
export function useRefreshAfterClaudeRun() {
  const client = useQueryClient();
  return (sessionId: string) => {
    void client.invalidateQueries({ queryKey: ["checkpoints", sessionId] });
    void client.invalidateQueries({ queryKey: ["handover", sessionId] });
    void client.invalidateQueries({ queryKey: ["timeline"] });
    void client.invalidateQueries({ queryKey: keys.live });
  };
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

const JSON_HEADERS = { "Content-Type": "application/json" };

/** The repos Write an issue can file to. Asked for only while the picker is open. */
export function useRepoTargets(enabled: boolean) {
  return useQuery({
    queryKey: keys.repoTargets,
    queryFn: () => apiFetch<RepoTargetsResponse>("/api/repo-targets"),
    enabled,
    retry: false,
  });
}

const DUE_NOTES_POLL_MS = 60_000;

/** Notes, all of them or those of one session or one issue. */
export function useNotes(params: { sessionId?: string; issueId?: number } = {}, enabled = true) {
  const search = new URLSearchParams();
  if (params.sessionId) search.set("session_id", params.sessionId);
  if (params.issueId !== undefined) search.set("issue_id", String(params.issueId));
  const query = search.toString();
  return useQuery({
    queryKey: keys.notes(params.sessionId, params.issueId),
    queryFn: () => apiFetch<{ notes: Note[] }>(`/api/notes${query ? `?${query}` : ""}`),
    select: (data) => data.notes,
    enabled,
  });
}

/** The notes whose reminder day has come and that are not Done. */
export function useDueNotes(enabled = true) {
  return useQuery({
    queryKey: keys.dueNotes,
    queryFn: () => apiFetch<{ notes: Note[] }>("/api/notes/due"),
    select: (data) => data.notes,
    enabled,
    refetchInterval: DUE_NOTES_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

// A note shows in the Timeline, in a session's history and in an issue's trace; an Issue note adds an issue.
function refreshNotes(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: ["notes"] });
  refreshIssues(client);
}

/** Saves a note. Local requests only; 422 when the text is empty, the day is past or an Issue note has no repo. */
export function useCreateNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: NoteRequest) =>
      apiFetch<{ note: Note }>("/api/notes", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(request) }),
    onSuccess: () => refreshNotes(client),
  });
}

/** Edits a saved note (Add details). Only the keys given change; null clears a session, an issue or the reminder. */
export function useUpdateNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...changes }: { id: number } & NoteChanges) =>
      apiFetch<{ note: Note }>(`/api/notes/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(changes) }),
    onSuccess: () => refreshNotes(client),
  });
}

/** Removes a note just saved (Undo). An Issue note's issue goes with it on the server. */
export function useUndoNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<{ deleted: number }>(`/api/notes/${id}`, { method: "DELETE" }),
    onSuccess: () => refreshNotes(client),
  });
}

/** Marks a reminder Done. */
export function useDoneNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<{ note: Note }>(`/api/notes/${id}/done`, { method: "POST" }),
    onSuccess: () => refreshNotes(client),
  });
}

/** Moves a reminder one hour on, or to 08:00 tomorrow. */
export function useSnoozeNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, until }: { id: number; until: "hour" | "tomorrow" }) =>
      apiFetch<{ note: Note }>(`/api/notes/${id}/snooze`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ until }),
      }),
    onSuccess: () => refreshNotes(client),
  });
}
