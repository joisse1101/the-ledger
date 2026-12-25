// Shapes of the JSON the Python server sends. Dates are ISO strings; the client
// formats them, and shows `--` for anything missing.

export type RemoteState = "off" | "starting" | "ready" | "failed";

/** Whether the app is reachable from other devices, and whether they may see and answer a
 *  session's pending prompts. Turning it on starts Docker, the web interface and the gateway as
 *  needed, so it passes through `starting`. Only the machine running the app can change it; it
 *  turns itself off after the saved Remote mode duration (8 hours until set) and on every backend
 *  restart. */
export interface RemoteMode {
  /** True only once `state` is `ready`. */
  enabled: boolean;
  /** ISO timestamp it turns itself off, or null while it is off. */
  expires_at: string | null;
  state: RemoteState;
  /** While `starting`: `docker`, `frontend` or `gateway`. */
  step: "docker" | "frontend" | "gateway" | null;
  /** While `failed`: why it could not start. */
  reason: string | null;
}

export type RemoteAddressKind = "tailscale" | "lan";

/** One address the gateway can be reached at, with its own sign-in code. */
export interface RemoteQrAddress {
  kind: RemoteAddressKind;
  /** The gateway's address without the token. */
  address: string;
  /** The address for showing under the code. */
  display_url: string;
  /** An SVG of this address's code on an opaque white square. */
  svg: string;
}

/** The gateway's sign-in code. Local requests only: the code contains the access token. The
 *  top-level `svg` and `display_url` are the default address's (the first of `addresses`). */
export interface RemoteQr {
  /** An SVG of the code on an opaque white square. */
  svg: string;
  /** The gateway's address without the token, for showing under the code. */
  display_url: string;
  expires_at: string | null;
  /** Every reachable address, default first. */
  addresses: RemoteQrAddress[];
}

/** Which copy of the app answered: the installed stable copy or a dev copy (a checkout or worktree). */
export interface InstanceInfo {
  role: "stable" | "dev";
  /** From the release manifest; null for a dev copy. */
  version: string | null;
  commit: string | null;
}

export interface Meta {
  instance: InstanceInfo;
  refreshed_at: string | null;
  /** True only when this request comes from the machine running the app; the delete controls and
   *  the Remote mode switch key off it. */
  is_local: boolean;
  remote_mode: RemoteMode;
  /** True once any prompt has been relayed since the backend started; auto-approve is offered
   *  nowhere until then. */
  relay_hook_seen: boolean;
}

/** One file in the file-drop folder; `modified` is a local ISO timestamp. */
export interface FileEntry {
  name: string;
  size: number;
  modified: string;
}

export interface FilesResponse {
  files: FileEntry[];
}

/** One entry of the worktree-folder list: a path inside a repo, relative to its root. */
export interface WorktreeFolder {
  path: string;
  /** Claude Code's own folder: always listed, never removable. */
  built_in: boolean;
}

/** Local requests only; the server refuses any other device. */
export interface Settings {
  /** The built-in folder first, then the user's in the order they were added. */
  worktree_folders: WorktreeFolder[];
  /** Folders of throwaway runs, in the same shape. Never built in: `.scratch` is only the starting entry. */
  scratch_folders: WorktreeFolder[];
  widget: {
    /** How many projects the desktop widget's Ledger-button tooltip lists: a whole number from 1 to 10. */
    max_projects: number;
    /** How many minutes the desktop widget's AFK switch stays on: a whole number from 1 to 240. */
    afk_minutes: number;
    /** Minutes of work after which the desktop widget opens its break window: a whole number from 1 to 240. */
    break_minutes: number;
  };
  remote: {
    /** Hours Remote mode stays on after it becomes ready: a whole number from 1 to 24, 8 until set. */
    duration_hours: number;
  };
  session_status: {
    /** Minutes of transcript silence before a working session shows Quiet: a whole number from 1 to 240, 30 until set. */
    quiet_minutes: number;
  };
}

export interface LiveContext {
  size: number;
  growth: number | null;
  history: number[];
  /** Ready-made text such as `394k ▲ +2.1k ▁▂▃`, from the server's format_context(). */
  label: string;
}

/** A dialog a live session is blocked on (a tool-permission prompt, or `AskUserQuestion`), relayed
 *  by the optional PermissionRequest hook. `id` is the API's own, and names the prompt in answers. */
export interface PendingDecision {
  id: string;
  tool_name: string;
  tool_input: Record<string, unknown>;
}

export interface PendingDecisionResponse {
  pending_decision: PendingDecision | null;
}

/** The tool whose prompt is a question rather than a permission request. */
export const QUESTION_TOOL = "AskUserQuestion";

/** What the dashboard sends back: approve/deny a permission prompt, or answer a question by its
 *  text -> a label or free text (an array only for a multi-select question). */
export type DecisionAnswer =
  | { decision: "allow"; always?: true }
  | { decision: "deny"; reason?: string }
  | { decision: "answer"; answers: Record<string, string | string[]> };

/** The latest prompt the app approved on a session's behalf. `at` is an ISO timestamp. */
export interface AutoApproved {
  tool_name: string;
  at: string;
}

/** How long ago a live session started or was last compacted: `ok` under 45 min, `should` up to
 *  55 min, `needs` beyond. `since` is the moment that time is measured from. */
export type CompactState = "ok" | "should" | "needs";

export interface CompactGrade {
  state: CompactState;
  since: string;
}

/** The one set of session statuses, computed by the API (`api/app/domain/session_status.py`). */
export type LiveStatus =
  | "working"
  | "working-in-background"
  | "needs-you"
  | "your-turn"
  | "handed-over"
  | "ended";

/** The status counts per Status filter option, before the Status filter itself is applied. */
export interface StatusCounts {
  all: number;
  ongoing: number;
  "handed-over": number;
  ended: number;
}

export interface LiveSession {
  session_id: string;
  pid: number;
  /** Every process id running this session, the main one first. Absent from an older backend. */
  pids?: number[];
  name: string;
  project: string;
  title: string;
  /** The typed status; never the registry's raw word. Null or absent when the registry's word is not one the Ledger lists. */
  status?: LiveStatus | null;
  /** The status as words, such as "Needs decision: Bash" or "Asking a question"; the raw text when there is no status. */
  status_label: string;
  /** The registry's own word, kept for a session with no status. */
  status_raw: string;
  /** The registry's `waitingFor` text; empty when not waiting. */
  waiting_for: string;
  /** Whole minutes of transcript silence, set only on a working session past the Quiet threshold. */
  quiet_minutes: number | null;
  kind: string;
  started_at: string | null;
  updated_at: string | null;
  last_message: string;
  first_prompt: string;
  /** The git branch the session runs on; empty when unknown. */
  git_branch: string;
  context: LiveContext | null;
  compact: CompactGrade | null;
  pending_decision: PendingDecision | null;
  auto_approve: boolean;
  last_auto_approved: AutoApproved | null;
}

export interface LiveResponse {
  sessions: LiveSession[];
}

/** Whether a session's cost is Claude Code's own reported figure, or this app's best-effort
 *  estimate (computed only from recognized models and the session's own main-thread turns). */
export type CostSource = "exact" | "estimated";

export interface TranscriptItem {
  session_id: string;
  project: string;
  title: string;
  started_at: string | null;
  updated_at: string | null;
  message_count: number;
  cost: number;
  cost_source: CostSource;
  /** Model ids this app's own pricing table didn't recognize while estimating; empty when every
   *  turn's model was priced (always empty on an `exact` session). */
  unpriced_models: string[];
  /** True only when Claude Code's own `cost-state` line flagged this session as unpriced; false on
   *  an `estimated` session that instead simply has no `cost-state` line yet (still in progress, or
   *  from a build too old to write one) - always false on an `exact` session. */
  cost_state_flagged: boolean;
  context: number | null;
  /** The model with the most main-thread responses in the session; empty if it had none. */
  model: string;
  /** True if the session ran an OpenSpec (`/opsx:*`) command or skill. */
  used_openspec: boolean;
  version: string;
  git_branch: string;
  /** The Claude Code worktree the session ran in; empty when it did not run in one. */
  worktree: string;
  live: boolean;
  /** The session that started this one with `claude -p`; null for a top-level session or an orphan. */
  parent_session_id: string | null;
  /** Every subagent the session started, at any depth. Already inside `cost`. */
  subagent_count: number;
  /** Child sessions it started directly. Their costs are not inside `cost`. */
  child_count: number;
  /** The folder the session was started in; empty when it cannot be determined. */
  folder: string;
  /** Whether `folder` is still a folder on this PC. */
  folder_exists: boolean;
  /** The typed session status, as on a Timeline card. Absent from an older backend. */
  status?: LiveStatus | null;
  status_label?: string;
  quiet_minutes?: number | null;
  /** The latest handover of the session, for its Continue button; null when it has none. */
  handover?: HandoverView | null;
  /** Where the session's work went. */
  follow_up?: SessionFollowUp;
  /** Flags on the session, for its "N flagged" tag. */
  flag_count?: number;
}

export interface FilterOptions {
  projects: string[];
  versions: string[];
  branches: string[];
  worktrees: string[];
}

export interface TranscriptsResponse {
  items: TranscriptItem[];
  /** Sessions matching the filters, not just this page. */
  total: number;
  options: FilterOptions;
  /** Sessions per Status filter option, ignoring the Status filter but not the other filters. */
  status_counts: StatusCounts;
}

export type SortField =
  | "project"
  | "title"
  | "session_id"
  | "started_at"
  | "updated_at"
  | "message_count"
  | "cost"
  | "context"
  | "model"
  | "used_openspec"
  | "version"
  | "git_branch"
  | "worktree";

export type SortDirection = "asc" | "desc";

export interface TranscriptQuery {
  q?: string;
  /** Puts this project's sessions before all others, over all pages. */
  first_project?: string;
  /** Lets `q` find by title and project too. */
  search_names?: boolean;
  project?: string[];
  version?: string[];
  branch?: string[];
  worktree?: string[];
  /** The Timeline filters, as `GET /api/timeline` reads them (see `lib/sessionFilters.ts`). */
  range?: string;
  months?: string[];
  status?: string;
  flagged_only?: boolean;
  sort?: SortField;
  dir?: SortDirection;
  limit?: number;
}

export interface SessionRecap {
  title: string;
  /** The CLI version; null for a session only the live registry knows. */
  version: string | null;
  last_message: string;
  first_prompt: string;
  started_at: string | null;
  updated_at: string | null;
  message_count: number | null;
  cost: number | null;
  cost_source: CostSource | null;
  unpriced_models: string[];
  cost_state_flagged: boolean;
  context: number | null;
  avg_tokens_per_message: number | null;
  /** The folder the session was started in; empty when it cannot be determined. */
  folder: string;
  folder_exists: boolean;
}

export interface ToolRef {
  name: string;
  hint: string;
}

export interface Turn {
  message_id: string;
  timestamp: string | null;
  new: number;
  cache_read: number;
  cache_written: number;
  output: number;
  context: number;
  tools: ToolRef[];
  cache_miss: boolean;
}

export interface Compaction {
  position: number;
  trigger: string;
  pre_tokens: number | null;
}

export interface ToolGrowth {
  tool: string;
  tokens: number;
  uses: number;
}

export interface LargestIncrease {
  index: number;
  tokens: number;
  tool: string;
  hint: string;
}

export interface BreakdownItem {
  label: string;
  tokens: number;
}

/** An estimated startup category (memory files, skills, custom agents, MCP instructions). */
export interface BreakdownCategory {
  name: string;
  tokens: number;
  items: BreakdownItem[];
}

/** The estimated startup content from response index `position` until the next snapshot. */
export interface BreakdownSnapshot {
  position: number;
  categories: BreakdownCategory[];
}

export interface BreakdownGrowth {
  tool: string;
  tokens: number;
}

/** One response's rows: its snapshot's categories + exact growth by tool + remainder = its context. */
export interface BreakdownTurn {
  snapshot: number;
  growth: BreakdownGrowth[];
  remainder: number;
}

export interface ContextBreakdown {
  snapshots: BreakdownSnapshot[];
  turns: BreakdownTurn[];
}

export interface SessionDetail {
  turns: Turn[];
  compactions: Compaction[];
  attribution: {
    floor: number;
    current: number;
    by_tool: ToolGrowth[];
    largest: LargestIncrease[];
  };
  /** null when the server could not build it. */
  breakdown: ContextBreakdown | null;
}

/** One subagent of a session. Its cost is always an estimate. `children` are the subagents it started. */
export interface SubagentNode {
  agent_id: string;
  agent_type: string;
  description: string;
  model: string;
  started_at: string | null;
  updated_at: string | null;
  message_count: number;
  cost: number;
  unpriced_models: string[];
  depth: number;
  children: SubagentNode[];
}

export interface SessionParent {
  session_id: string;
  title: string;
}

export interface SessionResponse {
  session_id: string;
  live: boolean;
  recap: SessionRecap | null;
  readable: boolean;
  detail: SessionDetail | null;
  parent: SessionParent | null;
  subagents: SubagentNode[];
  children: TranscriptItem[];
  /** The session's cost plus its child sessions' costs at every depth; null for a session with no transcript row. */
  total_with_children: number | null;
  /** The session's latest handover, for Continue; null when it has none. */
  handover?: HandoverView | null;
  /** Where the session's work went. */
  follow_up?: SessionFollowUp;
  /** The session's typed status, for the card's header badge. Absent when it could not be read. */
  status?: LiveStatus | null;
  status_label?: string;
  quiet_minutes?: number | null;
  /** Flags on the session (messages, checkpoints, and follow-ups on the session that are not Done), for the header tag. */
  flag_count?: number;
}

/** `GET /api/sessions/{id}/helpers`: what expanding a row shows. */
export interface SessionHelpersResponse {
  session_id: string;
  subagents: SubagentNode[];
  children: TranscriptItem[];
}

export interface Project {
  path: string;
  name: string;
  trust_accepted: boolean;
  last_session_id: string | null;
  last_version: string;
  last_cost: number | null;
  last_start_time: string | null;
  last_duration_ms: number | null;
  lines_added: number | null;
  lines_removed: number | null;
  mcp_servers: string[];
}

export interface ProjectsResponse {
  projects: Project[];
}

/** A project's repo on its host. Everything but `path` is null when unknown: no remote, a host other
 *  than GitHub (no counts), or the GitHub CLI missing or signed out. */
export interface ProjectRepo {
  path: string;
  host: string | null;
  url: string | null;
  issues: number | null;
  prs: number | null;
}

export interface ProjectReposResponse {
  repos: ProjectRepo[];
}

/** One block of a project's init files, as the toolkit's check reports it. `section` is null for a
 *  whole-file block. */
export interface InitBlock {
  file: string;
  section: string | null;
  state: "current" | "stale" | "missing";
}

/** One command's result. `unknown` (check missing, failed or unreadable) always has no blocks. */
export interface InitCheck {
  status: "up-to-date" | "outdated" | "not-set-up" | "not-applicable" | "unknown";
  blocks: InitBlock[];
}

/** How current a project's OpenSpec and docs setups are against the toolkit's templates. */
export interface ProjectInitStatus {
  path: string;
  opsx: InitCheck;
  docs: InitCheck;
}

export interface ProjectInitStatusResponse {
  statuses: ProjectInitStatus[];
}

export const TIME_RANGES = [
  "All time",
  "Today",
  "Yesterday",
  "Past week",
  "Past month",
  "Past quarter",
  "Past year",
] as const;

export type TimeRange = (typeof TIME_RANGES)[number];

export interface DurationFigure {
  seconds: number;
  label: string;
}

export interface MoneyFigure {
  amount: number;
  label: string;
}

/** A raw token count - unlike DurationFigure/MoneyFigure, not pre-formatted server-side; the
 *  frontend humanises it the same way as the Context column/detail figures (`formatContext`). */
export interface TokenFigure {
  amount: number;
}

/** Extremes also say which session they came from, and that session's cost source (present even
 *  for a non-cost extreme, e.g. longest session, since the server attaches it uniformly). */
export type WithSession<T> = T & {
  project: string | null;
  session_id: string | null;
  cost_source: CostSource | null;
  unpriced_models: string[];
  cost_state_flagged: boolean;
};

export interface OverviewSummary {
  projects: number;
  /** Distinct git branches among these transcripts (the same key `group_by: "branch"` uses). */
  branches: number;
  /** Distinct Claude Code worktrees among these transcripts. */
  worktrees: number;
  sessions: number;
  messages: number;
  avg_messages_per_session: number | null;
  duration: {
    average: DurationFigure;
    longest: WithSession<DurationFigure>;
    shortest: WithSession<DurationFigure>;
    total: DurationFigure;
  };
  cost: {
    average: MoneyFigure;
    most_expensive: WithSession<MoneyFigure>;
    cheapest: WithSession<MoneyFigure>;
    total: MoneyFigure;
  };
  tokens: {
    total: number;
    average: number;
    most: WithSession<TokenFigure>;
    least: WithSession<TokenFigure>;
  };
}

/** One donut/bar row: a project on Overview, a work stream (`wt <name>` for a worktree, else the git branch) on a project's own charts. */
export interface GroupTotals {
  group: string;
  sessions: number;
  messages: number;
  cost: number;
  tokens: number;
  share: number;
  messages_pct: number;
  cost_pct: number;
}

/** One 30-minute block of the local day; `minute` is its start, in minutes after midnight. */
export interface ActivityBucket {
  minute: number;
  label: string;
  sessions: number;
  messages: number;
}

export type OverviewGroupBy = "project" | "branch" | "worktree";

export type OverviewResponse =
  | { range: string; empty: true; available_ranges: string[] }
  | {
      range: string;
      empty: false;
      /** The time ranges that contain at least one session (within the project, when scoped to one). */
      available_ranges: string[];
      summary: OverviewSummary;
      groups: GroupTotals[];
      /** The one order every grouped chart uses; colors follow a group's index in it. */
      group_order: string[];
      activity: ActivityBucket[];
    };

/** A repo Write an issue can file to: a listed project or a worktree inside one. The write request
 *  names only `id`; the server resolves the folder from its own list. */
export interface RepoTarget {
  id: string;
  label: string;
  kind: string;
  path: string;
  project_path: string;
}

export interface RepoTargetsResponse {
  targets: RepoTarget[];
}

/** One MCP key as listed. The key's value is never part of it: the server keeps only a hash. */
export interface McpKey {
  id: string;
  name: string;
  /** ISO timestamp. */
  created_at: string;
  /** ISO timestamp of the last request that used it, or null while it has never been used. */
  last_used: string | null;
}

/** The reply to creating a key: the one time its full value (`key`) is sent. */
export interface CreatedMcpKey extends McpKey {
  key: string;
}

export interface McpKeysResponse {
  keys: McpKey[];
}

/** One checkpoint of a session, as `GET /api/sessions/{id}/checkpoints` lists it. */
export interface Checkpoint {
  id: number;
  session_id: string;
  created_at: string;
  summary: string;
  source: "ledger" | "session";
  state: "ok" | "failed";
  through_line: number | null;
  error: string;
}

/** The latest checkpoint carried on a Timeline card. */
export interface CardCheckpoint {
  id: number;
  created_at: string;
  summary: string;
  state: "ok" | "failed";
  source: "ledger" | "session";
  /** Why a failed summary failed; set only when `state` is "failed". */
  error?: string;
}

/** The two Claude actions on a session; each runs only after an estimate and a confirmation. */
export type ClaudeAction = "summarise" | "handover";

/** A Claude run the server tracks for one session (`card.claude.run`). The server keeps a finished run
 *  until the next run for the session or a restart. */
export interface ClaudeRun {
  action: ClaudeAction;
  state: "running" | "done" | "failed";
  model: string;
  error?: string;
  finished_at?: string;
  /** About how many tokens the run sent, worked out when it started. */
  input_tokens?: number;
  /** A handover's note and point as they were sent, so it can be tried again as it was. */
  request?: { note: string; point: HandoverPoint | null };
  /** What a finished run produced: `{checkpoint}` for a summary, `{handover, follow_up}` for a handover. */
  result?: { checkpoint?: { created_at?: string }; handover?: { created_at?: string }; follow_up?: HandoverFollowUpResult | null };
}

/** What the Timeline card may do with Claude now; `reason` is the visible text when `enabled` is false. */
export interface CardClaude {
  summarise: { enabled: boolean; reason: string };
  write_handover: { enabled: boolean; reason: string; again: boolean };
  run: ClaudeRun | null;
}

/** The answer of an estimate route: no Claude call was made to work it out. */
export interface ClaudeEstimate {
  model: string;
  input_tokens: number;
  reply_cap_tokens: number;
  nothing_new?: boolean;
}

/** One Timeline card (`GET /api/timeline`). */
export interface TimelineCard {
  session_id: string;
  title: string;
  project: string;
  git_branch: string | null;
  worktree: string | null;
  started_at: string | null;
  updated_at: string | null;
  /** The first prompt, cut short. */
  why: string;
  status?: LiveStatus | null;
  status_label: string;
  quiet_minutes: number | null;
  latest_checkpoint: CardCheckpoint | null;
  /** The newest summary that worked; `latest_checkpoint` is the newest attempt, failed or not. */
  last_summary?: CardCheckpoint | null;
  checkpoint_count: number;
  flag_count: number;
  handover: HandoverView | null;
  /** Where the session's work went. */
  follow_up?: SessionFollowUp;
  /** The failed handover attempt of a Your turn session, until the session changes or a retry works. */
  handover_failure: { created_at: string; error: string } | null;
  /** The folder the session was started in; empty when it cannot be determined. */
  folder: string;
  folder_exists: boolean;
  /** Summarise and Write handover: availability, reasons and the run in flight. */
  claude?: CardClaude;
}

export interface TimelineResponse {
  cards: TimelineCard[];
  /** Cards per status before the Status filter, so the summary strip does not change with it. */
  counts: Record<LiveStatus, number>;
  /** Cards per Status filter option, ignoring the Status filter but not the other filters. */
  status_counts: StatusCounts;
  range: string | null;
  months: string[];
}

/** The pull request a finished session's branch led to. */
export interface PullRequestOutcome {
  kind: "pull-request";
  number: number;
  state: "merged" | "open" | "closed";
  url: string;
}

export interface ReportCompletedItem {
  session_id: string;
  title: string;
  why: string;
  project: string;
  git_branch: string | null;
  completed_at: string | null;
  /** The time as the server wrote it into the Markdown, for example "Mon 14 Dec, 12:43". */
  when: string;
  status?: LiveStatus | null;
  /** Where the session's work went. */
  follow_up?: SessionFollowUp;
  flag_count?: number;
  outcome: PullRequestOutcome | null;
  outcome_text: string;
}

export interface ReportOngoingItem {
  session_id: string;
  title: string;
  project: string;
  git_branch: string | null;
  status?: LiveStatus | null;
  status_label: string;
  quiet_minutes: number | null;
  note: string;
  /** Where the session's work went. */
  follow_up?: SessionFollowUp;
  flag_count?: number;
}

export interface ReportSection {
  name: string;
  completed: ReportCompletedItem[];
  ongoing: ReportOngoingItem[];
}

/** `GET /api/progress-report`: `markdown` is the text Copy as text copies, written by the server. */
export interface ProgressReport {
  range_label: string;
  markdown: string;
  projects: ReportSection[];
  completed_count: number;
  ongoing_count: number;
  /** Sessions per Status filter option, ignoring the Status filter but not the other filters. */
  status_counts: StatusCounts;
  /** The finished sessions in range with no summary (all of them, not only the 10 a press would take). */
  missing_notes?: MissingNotes;
  /** The Summarise missing notes batch: running, or the last finished one; null when none has started. */
  run?: ReportRun | null;
}

export interface MissingNotes {
  count: number;
  session_ids: string[];
}

export interface ReportRunFailure {
  session_id: string;
  title: string;
  reason: string;
}

/** The batch run behind Summarise missing notes. `progress.done` counts every session tried. */
export interface ReportRun {
  action: "summarise-missing";
  state: "running" | "done" | "failed";
  model: string;
  error?: string;
  finished_at?: string;
  /** About how many tokens the batch sent, in total. */
  input_tokens?: number;
  progress: { done: number; total: number; failed: ReportRunFailure[] };
}

/** The answer of the combined estimate: at most 10 sessions per press, `total_missing` is how many lack a summary. */
export interface ReportEstimate extends ClaudeEstimate {
  sessions: number;
  total_missing: number;
}

export interface Handover extends HandoverView {
  id: number;
  session_id: string;
  text: string;
}

/** What a card shows of a handover: the file, its follow-up and the resume prompt (never the text). */
export interface HandoverView {
  created_at: string;
  pointer: string;
  /** Null when it could not be created (see `follow_up_error`). */
  follow_up?: FollowUpRef | null;
  follow_up_error?: string;
  /** The three-line prompt for a new session; null when none can be built (see `resume_prompt_reason`). */
  resume_prompt?: string | null;
  resume_prompt_reason?: string;
}

export type FollowUpKind = "fix-later" | "bookmark" | "handover";
export type FollowUpStatus = "waiting" | "picked-up" | "done";

export interface FollowUpRef {
  id: number;
  title: string;
  status: FollowUpStatus;
}

/** The other session of a handover: the one that continued it, or the one it continues. `id` is the
 *  follow-up's number. */
export interface LinkedSession {
  id: number;
  session_id: string;
  title: string;
  deleted: boolean;
}

/** The `follow_up` of a session: its own Waiting handover, who continued its latest one, and whose handover
 *  it continues. Each is null when it does not hold. */
export interface SessionFollowUp {
  waiting: { id: number; title: string } | null;
  continued_in: LinkedSession | null;
  continues: LinkedSession | null;
}

/** What a finished Write handover run says of its follow-up: the follow-up, or only an error. */
export type HandoverFollowUpResult = FollowUpRef | { error: string };

/** A session a follow-up names, as its Timeline card shows it now; a deleted one keeps only its title. */
export interface FollowUpSession {
  session_id: string;
  title: string;
  deleted: boolean;
  status: LiveStatus | null;
  status_label: string | null;
  folder: string;
  folder_exists: boolean;
  how: FollowUpStepHow;
  at: string;
}

export type FollowUpStepKind = "flagged" | "handover_written" | "picked_up" | "linked" | "done" | "reopened";
export type FollowUpStepHow = "ledger" | "session_id" | "prompt" | "hand" | "you";

/** One step of a follow-up's history. Undone steps are not listed. */
export interface FollowUpStep {
  id: number;
  /** One user action or one detection; Undo takes back a whole action. */
  action_id: string;
  kind: FollowUpStepKind;
  how: FollowUpStepHow;
  at: string;
  session_id: string | null;
  session_title: string;
  session_deleted: boolean;
  session_status: LiveStatus | null;
  session_status_label: string | null;
  /** The handover's file name; empty for any other step. */
  pointer: string;
  undoable: boolean;
}

interface FollowUpFlagBase {
  flag_id: number;
  session_id: string;
  session_title: string | null;
  session_deleted: boolean;
  excerpt: string;
  note: string;
  flagged_at: string;
}

/** A flagged message a follow-up came from. It keeps its own text, so it reads once the session is gone. */
export interface MessageFollowUpFlag extends FollowUpFlagBase {
  type: "message";
  message_index: number;
  role: "user" | "assistant";
  kind: "text" | "tool_result";
  message_at: string | null;
}

/** A flagged checkpoint (or the Started row) a follow-up came from. */
export interface CheckpointFollowUpFlag extends FollowUpFlagBase {
  type: "checkpoint";
  /** Null for the Started row. */
  checkpoint_id: number | null;
  row_kind: "started" | "checkpoint";
  row_at: string | null;
}

export type FollowUpFlag = MessageFollowUpFlag | CheckpointFollowUpFlag;

/** The latest handover of a handover follow-up, with the session that wrote it. */
export interface FollowUpHandover extends HandoverView {
  session_id: string;
  session_deleted: boolean;
  session_status: LiveStatus | null;
  session_status_label: string | null;
  folder: string;
  folder_exists: boolean;
}

/** One issue a follow-up links to, on GitHub or GitLab. */
export interface LinkedIssue {
  id: number;
  provider: "github" | "gitlab";
  host: string;
  repo: string;
  number: number;
  url: string;
  label: string;
  status: "not-checked" | "open" | "closed" | "not-planned";
  title: string;
  /** Why the last check failed; empty when it did not. */
  error: "" | "not-found" | "no-cli" | "unreachable" | "failed";
  checked_at: string | null;
}

/** An issue read from typed text, not yet linked to any follow-up. */
export type ReadIssue = Pick<LinkedIssue, "provider" | "host" | "repo" | "number" | "url" | "label">;

/** What `POST /api/issue-links/read` takes: `linked` are the links read already. */
export interface ReadIssuesRequest {
  text: string;
  project: string;
  linked: string[];
}

/** The read issues, the refused entries as typed, and why the first of them was refused. */
export interface ReadIssuesResult {
  issues: ReadIssue[];
  left: string[];
  error: string | null;
}

/** The answer of adding issues to a follow-up: the new ids, the refused entries as typed, and why the first of them
 *  was refused. */
export interface AddIssuesResult {
  follow_up: FollowUp;
  added: number[];
  left: string[];
  error: string | null;
}

/** The answer of a status check; `reached` is false, and nothing changed, when no server could be reached. */
export interface CheckIssuesResult {
  follow_up: FollowUp;
  reached: boolean;
}

/** The answer of `GET /api/issue-repo`: the repo a plain issue number means in a project. */
export interface IssueRepoResponse {
  repo: { provider: LinkedIssue["provider"]; label: string } | null;
}

export interface FollowUp {
  id: number;
  kind: FollowUpKind;
  title: string;
  note: string;
  project: string;
  status: FollowUpStatus;
  /** In the order they were linked. */
  issues: LinkedIssue[];
  created_at: string;
  updated_at: string;
  flagged_in: FollowUpSession | null;
  current_session: FollowUpSession | null;
  steps: FollowUpStep[];
  flags: FollowUpFlag[];
  notes: Note[];
  handover: FollowUpHandover | null;
  /** A likely continuation of a Waiting handover; null or absent when there is none. */
  suggestion?: FollowUpSuggestion | null;
  /** The time of a Waiting handover's newest handover note that counts; null or absent for the rest. */
  waiting_since?: string | null;
}

/** A session that may have continued a handover: it edited files the handed-over session also edited. */
export interface FollowUpSuggestion {
  session_id: string;
  title: string;
  started_at: string;
  /** The name of one shared file, without folders. */
  shared_file: string;
  shared_count: number;
}

/** The session a follow-up can be carried on in, and whether it can be reopened now. */
export interface SameSession {
  session_id: string;
  title: string;
  folder: string;
  state: "available" | "open" | "deleted" | "folder-gone";
}

/** The answer of `POST /api/follow-ups/{id}/prompt`. */
export interface ContinuePrompt {
  prompt: string | null;
  /** Why there is no prompt. */
  reason: string;
  /** The note file the prompt names; empty when none could be saved. */
  file: string;
  /** Where to start the new session. */
  folder: string;
  folder_exists: boolean;
  same_session: SameSession | null;
}

/** What a change of status answers: the follow-up and the id Undo takes. */
export interface FollowUpAction {
  follow_up: FollowUp;
  action_id: string;
}

/** One handover to mark done, with the suggested session the user saw on it, if any. */
export interface DoneItem {
  id: number;
  link_session_id?: string;
}

/** The answer of `POST /api/follow-ups/done`. */
export interface DoneSeveral {
  follow_ups: FollowUp[];
  action_id: string;
}

/** The answer of `POST /api/follow-ups/undo`: `skipped` names those changed since, which stay as they are. */
export interface UndoSeveral extends DoneSeveral {
  skipped: { id: number; title: string }[];
}

/** Why a 409 from `POST /api/follow-ups/done` changed nothing, one entry per handover. */
export interface DoneConflict {
  id: number;
  title: string;
  reason: "not-waiting" | "suggestion-changed";
}

/** The follow-up fields a message or checkpoint flag carries. */
interface FlagFollowUpFields {
  follow_up_id: number;
  follow_up_title: string;
  follow_up_kind: FollowUpKind;
  follow_up_status: FollowUpStatus;
  issues: LinkedIssue[];
}

/** The flag on one checkpoint history row, from `GET /api/sessions/{id}/checkpoint-flags`. */
export interface CheckpointFlag extends FlagFollowUpFields {
  id: number;
  session_id: string;
  /** Null for the Started row. */
  checkpoint_id: number | null;
  row_kind: "started" | "checkpoint";
  row_at: string | null;
  excerpt: string;
  note: string;
  flagged_at: string;
}

/** The kinds a user can flag as; a handover's follow-up comes only from a handover. */
export type FlagKind = "fix-later" | "bookmark";

/** What flagging a row sends: a checkpoint id, or `started: true` for the Started row. */
export interface CheckpointFlagRequest {
  checkpoint_id?: number;
  started?: boolean;
  kind: FlagKind;
  note: string;
  github_issue?: IssueWriteRequest;
  /** Existing issues to link, as full links. */
  issue_links?: string[];
}

/** The flag on one message. */
export interface MessageFlag extends FlagFollowUpFields {
  id: number;
  session_id: string;
  message_index: number;
  flagged_at: string;
  note: string;
}

/** One text or tool-result message of a session, from `GET /api/sessions/{id}/messages`. */
export interface SessionMessage {
  /** Position among every message of the session, tool calls included. */
  index: number;
  entry_uuid: string | null;
  block_position: number;
  role: "user" | "assistant";
  kind: "text" | "tool_result";
  time: string | null;
  text: string;
  truncated: boolean;
  flag: MessageFlag | null;
}

export interface SessionMessagesPage {
  messages: SessionMessage[];
  offset: number;
  /** Where the next page starts; offsets count tool calls too, so a page can hold fewer than its limit. */
  next_offset: number;
  has_more: boolean;
  /** Every message flag of the session, not only those on the pages loaded. */
  flagged_total: number;
}

export interface MessageFlagRequest {
  index: number;
  kind: FlagKind;
  note?: string;
  /** Fix later only: the GitHub issue is created after the follow-up is saved. */
  github_issue?: IssueWriteRequest;
  issue_links?: string[];
}

/** What became of an asked-for GitHub issue: its link, or why it was not created. Null when none was asked. */
export type GithubResult = { url: string } | { error: string };

export interface MessageFlagResult {
  flag: MessageFlag;
  follow_up: FollowUp;
  github: GithubResult | null;
}

export interface CheckpointFlagResult {
  flag: CheckpointFlag;
  follow_up: FollowUp;
  github: GithubResult | null;
}

/** What flagging a note sends and gets back. */
export interface NoteFlagRequest {
  kind: FlagKind;
  note?: string;
  issue_links?: string[];
}

export interface NoteFlagResult {
  note: Note;
  follow_up: FollowUp;
}

/** Where a handover says the work stopped: exactly one of the three. */
export type HandoverPoint = { message_index: number } | { checkpoint_id: number } | { started: true };

/** The optional body of the handover estimate and run. */
export interface HandoverExtras {
  note?: string;
  point?: HandoverPoint;
}

/** What `POST /api/follow-ups/draft` makes from a note: no model is called. */
export interface IssueDraft {
  title: string;
  prompt: string;
  issue_body: string;
}

export interface FlagSessionRequest {
  session_id: string;
  kind: FlagKind;
  note?: string;
  title?: string;
  github_issue?: IssueWriteRequest;
  issue_links?: string[];
}

export interface IssueWriteRequest {
  target_id: string;
  title: string;
  body: string;
}

export type NoteKind = "log" | "thought";

/** A note the user wrote: `GET /api/notes`. `remind_at` is 08:00 local of the reminder day, as a timestamp. */
export interface Note {
  id: number;
  kind: NoteKind;
  text: string;
  session_id: string | null;
  /** Set only on a note tagged before follow-ups. */
  follow_up_id: number | null;
  next_action: string;
  remind_at: string | null;
  done_at: string | null;
  created_at: string;
  updated_at: string;
  /** The follow-up made by flagging this note; null or absent while it is not flagged. */
  flag_follow_up?: (FollowUpRef & { kind: FollowUpKind }) | null;
}

/** The body of `POST /api/notes`. `remind_on` is a day, `YYYY-MM-DD`. */
export interface NoteRequest {
  text: string;
  kind?: NoteKind;
  session_id?: string;
  next_action?: string;
  remind_on?: string;
}

/** The body of `PATCH /api/notes/{id}`: only the keys given change; null clears `session_id` or `remind_on`. */
export interface NoteChanges {
  text?: string;
  session_id?: string | null;
  next_action?: string;
  remind_on?: string | null;
}
