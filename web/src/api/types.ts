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
  terminals: {
    /** How many portal sessions may run at once: a whole number from 1 to 10, 4 until set. */
    max_sessions: number;
  };
  session_status: {
    /** Minutes of transcript silence before a working session shows Quiet: a whole number from 1 to 240, 30 until set. */
    quiet_minutes: number;
  };
  checkpoints: {
    /** Hours between the Ledger's checkpoint summaries: 1 or 2, 1 until set. */
    interval_hours: number;
  };
  handover: {
    /** Minutes in Your turn before the Ledger writes a handover: a whole number from 5 to 240, 20 until set. */
    after_minutes: number;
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
  | "ended"
  | "unknown";

export interface LiveSession {
  session_id: string;
  pid: number;
  /** Every process id running this session, the main one first. Absent from an older backend. */
  pids?: number[];
  name: string;
  project: string;
  title: string;
  /** The typed status; never the registry's raw word. */
  status: LiveStatus;
  /** The status as words: "Needs permission" or "Has a question" for a waiting session, the raw text for `unknown`. */
  status_label: string;
  /** The registry's own word, for an `unknown` status. */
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
  /** The paired device's name that switched auto-approve on; null for the PC or when it is off. */
  auto_approve_by: string | null;
  last_auto_approved: AutoApproved | null;
  /** Present, and equal to `session_id`, only when a portal terminal runs this session. */
  terminal_id?: string;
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
  /** The typed session status, as on a Timeline card. Absent from an older backend. */
  status?: LiveStatus;
  status_label?: string;
  quiet_minutes?: number | null;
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

/** A folder a portal session can start in: a listed project or a worktree inside one. The start
 *  request names only `id`; the server resolves the folder from its own list. */
export interface TerminalTarget {
  id: string;
  label: string;
  kind: string;
  path: string;
  project_path: string;
  /** A live session already runs in this folder: Continue may open it a second time. */
  has_live_session: boolean;
}

export interface TerminalTargetsResponse {
  targets: TerminalTarget[];
}

export type TerminalStatus = "running" | "exited";

/** Who ended a session: the user (stopped it), or a crash; null when it ended on its own or still runs. */
export type EndedBy = "user" | "crash";

/** The tool that was running when a session crashed. */
export interface CrashTool {
  tool_use_id: string;
  name: string;
  summary: string;
}

/** One portal session as the session host reports it. `started_by` is `local` or a device id;
 *  `started_at` and `ended_at` are ISO timestamps. */
export interface TerminalSession {
  id: string;
  target_id: string;
  label: string;
  cwd: string;
  started_at: string;
  started_by: string;
  viewers: number;
  status: TerminalStatus;
  exit_code: number | null;
  ended_at: string | null;
  ended_by: EndedBy | null;
  crash_tool: CrashTool | null;
  /** The model id the session reports (such as `claude-opus-4-5`); null until known. */
  model: string | null;
  /** The worktree's name when the session runs in one; null otherwise. */
  worktree: string | null;
  /** The folder the session worked in was removed: the session is read-only. Absent from older hosts. */
  folder_missing?: boolean;
}

/** A folder's uncommitted changes (`git diff HEAD`): files changed, lines added and removed. */
export interface TerminalChanges {
  files: number;
  added: number;
  removed: number;
}

/** A row of the terminals list for a session the portal runs. `session_id` is the Claude session
 *  it runs, or null while that is not known yet. */
export interface PortalTerminalRow extends TerminalSession {
  origin: "portal";
  session_id: string | null;
  folder_exists: boolean;
  /** The session's permission mode as the host reports it; null until known. */
  permission_mode: string | null;
  model: string | null;
  /** Tasks running or waiting; 0 once the session has ended. */
  task_count: number;
  worktree: string | null;
  changes: TerminalChanges | null;
}

/** A row for a session Claude Code runs outside the portal (running, or ended in the last ten
 *  minutes). It has no exit code and no viewers; `id` equals `session_id`. */
export interface ExternalTerminalRow {
  id: string;
  origin: "terminal";
  session_id: string;
  label: string;
  status: TerminalStatus;
  started_at: string | null;
  ended_at: string | null;
  /** Terminal rows carry no end reason. */
  ended_by?: undefined;
  folder_exists: boolean;
  /** Terminal rows have no mode. */
  permission_mode?: undefined;
  /** The portal does not know a terminal's model or tasks. */
  model: string | null;
  task_count: number;
  changes: TerminalChanges | null;
}

export type TerminalRow = PortalTerminalRow | ExternalTerminalRow;

export interface TerminalsResponse {
  sessions: TerminalRow[];
  /** Portal sessions running now: the count the server's own refusal uses. */
  running: number;
  /** How many portal sessions may run at once (the limit set in Settings). */
  max_running: number;
}

/** What the browser may ask for: a fresh session, or the folder's latest one (resumed by its id). */
export type StartMode = "new" | "continue";

/** Where a Claude session runs: in a portal session, in a process the portal did not start, or nowhere. */
export interface SessionRunState {
  state: "in_portal" | "running_elsewhere" | "ended";
  /** The portal session's id, when `state` is `in_portal`. */
  portal_id?: string;
  /** The session's recorded folder path, or null when the server does not know it. */
  folder: string | null;
  folder_exists: boolean;
  /** Portal sessions running now, and how many may run at once. */
  running: number;
  max_running: number;
}

/** A worktree to create before the session starts: a name and a type, never a path. */
export interface NewWorktree {
  name: string;
  type: string;
}

/** What the start form sends. The target is the project when `new_worktree` is set. */
export interface StartTerminalRequest {
  target_id: string;
  mode?: StartMode;
  /** The mode the session begins in; left out means "default". `bypassPermissions` is refused off the PC. */
  permission_mode?: PermissionMode;
  new_worktree?: NewWorktree;
}

/** What Start fresh sends: the terminal size, never a path (the server reads the folder from the session). */
export interface StartFreshRequest {
  cols: number;
  rows: number;
}

/** Why a start failed, as the server's stable `reason` key on its error body. */
export type StartFailureReason = "folder_missing" | "worktree_exists" | "limit";

/** Single-use WebSocket ticket; `expires_at` is POSIX seconds. */
export interface TerminalTicket {
  ticket: string;
  expires_at: number;
}

export type SessionState = "idle" | "busy" | "exited";

/** The permission modes the view offers. `bypassPermissions` ("Auto-approve") is offered on the PC only. */
export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypassPermissions";

/** An Agent SDK message as the session host sends it: the message's fields as a plain object, plus
 *  `kind`, the name of its class (`AssistantMessage`, `UserMessage`, `SystemMessage`, ...). */
export interface SdkMessage {
  kind: string;
  [field: string]: unknown;
}

/** What the session host sends over a terminal WebSocket, every frame as JSON text. */
export type TerminalFrame =
  | { type: "event"; seq: number; message: SdkMessage }
  | {
      type: "status";
      state: SessionState;
      claude_session_id: string | null;
      permission_mode: string | null;
      slash_commands: string[];
      model: string | null;
      worktree: string | null;
      ended_by: EndedBy | null;
      crash_tool: CrashTool | null;
      /** The folder the session worked in was removed. */
      folder_missing: boolean;
    }
  | { type: "cleared"; claude_session_id: string | null }
  | { type: "error"; message: string; id: string | null }
  | { type: "sent"; id: string }
  | { type: "exit"; code: number | null; ended_at: string; ended_by: EndedBy | null; crash_tool: CrashTool | null }
  | { type: "tasks"; tasks: BackgroundTask[]; omitted: number }
  | { type: "closed"; reason: string }
  | { type: "heartbeat" };

/** Where a background task stands: `waiting` is a task that is blocked on something. */
export type TaskState = "running" | "waiting" | "done" | "failed";

/** One background task of a session, as the host's `tasks` frame lists it. Times are epoch seconds. */
export interface BackgroundTask {
  id: string;
  name: string;
  description: string;
  state: TaskState;
  end_status: string | null;
  started_at: number | null;
  ended_at: number | null;
  last_tool: string | null;
  summary: string | null;
  output_file: string | null;
  /** True when the session ended while the task was still running or waiting. */
  unfinished: boolean;
}

/** What a viewer sends to the session host. */
export type TerminalClientFrame =
  | { type: "send"; id: string; text: string }
  | { type: "set_mode"; mode: PermissionMode }
  | { type: "end_task"; task_id: string };

/** Where a task's output text came from: its output file, or the host's progress lines. */
export type TaskOutputSource = "file" | "progress";

/** `GET /api/terminals/{id}/tasks/{task_id}/output`. `truncated` is true when only the newest part is kept. */
export interface TaskOutputResponse {
  text: string;
  truncated: boolean;
  source: TaskOutputSource;
}

/** One entry of a session's saved conversation (`GET /api/terminals/{id}/history`). Absent fields
 *  are left out of the JSON. A tool result carries `is_error` when the saved file says it failed. */
export interface TerminalHistoryEntry {
  role: "user" | "assistant";
  kind: "text" | "tool_use" | "tool_result";
  timestamp?: string;
  text?: string;
  name?: string;
  /** The tool input as JSON text. */
  input?: string;
  truncated?: boolean;
  is_error?: boolean;
  /** On a tool call and its result: the call's id. Left out when the saved file has none. */
  tool_use_id?: string;
  uuid?: string;
}

/** A page of history, oldest first. `next_before` is the cursor of the next older page, or null. */
export interface TerminalHistoryPage {
  entries: TerminalHistoryEntry[];
  next_before: number | null;
}

/** Why a session's changes cannot be shown. The server answers 200 with `available: false`. */
export type TerminalChangesReason = "folder_missing" | "not_a_repository" | "no_baseline" | "git_failed";

export interface TerminalChangesFile {
  path: string;
  /** Null for a binary file. */
  added: number | null;
  deleted: number | null;
  binary: boolean;
  committed: boolean;
}

/** The files a session changed since it started. `reason` is null when `available`. */
export interface TerminalChangesResponse {
  available: boolean;
  reason: TerminalChangesReason | null;
  base_commit_short: string | null;
  files: TerminalChangesFile[];
  truncated: boolean;
}

export interface TerminalDiffLine {
  kind: "context" | "added" | "removed";
  /** Null for an added line. */
  old_no: number | null;
  /** Null for a removed line. */
  new_no: number | null;
  text: string;
}

export type TerminalDiffHunk = TerminalDiffLine[];

/** One file's diff as hunks of lines. `reason` is null when `available`. */
export interface TerminalFileDiff {
  available: boolean;
  reason: TerminalChangesReason | null;
  path: string;
  binary: boolean;
  hunks: TerminalDiffHunk[];
  truncated: boolean;
}

export type PairStatus = "pending" | "approved" | "rejected";

export interface PairRequest {
  id: string;
  name: string;
  short_code: string;
  status: PairStatus;
  /** Set once approved. */
  device_id: string | null;
}

/** A paired device. `paired_at` and `last_seen` are POSIX seconds; `sessions` are the portal
 *  sessions it has open now. */
export interface Device {
  id: string;
  name: string;
  paired_at: number;
  last_seen: number;
  sessions: string[];
}

export interface DevicesResponse {
  devices: Device[];
  /** Only a local request gets pending requests. */
  pending: PairRequest[];
}

export interface DeviceChallenge {
  nonce: string;
  expires_at: number;
}

export interface DeviceProof {
  credential: string;
  expires_at: number;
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
  status: LiveStatus;
  status_label: string;
  quiet_minutes: number | null;
  latest_checkpoint: CardCheckpoint | null;
  checkpoint_count: number;
  flag_count: number;
  handover: { created_at: string; pointer: string } | null;
  /** The failed handover attempt of a Your turn session, until the session changes or a retry works. */
  handover_failure: { created_at: string; error: string } | null;
}

export interface TimelineResponse {
  cards: TimelineCard[];
  /** Cards per status before the Status filter, so the summary strip does not change with it. */
  counts: Record<LiveStatus, number>;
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
  status: LiveStatus;
  outcome: PullRequestOutcome | null;
  outcome_text: string;
}

export interface ReportOngoingItem {
  session_id: string;
  title: string;
  project: string;
  git_branch: string | null;
  status: LiveStatus;
  status_label: string;
  quiet_minutes: number | null;
  note: string;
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
}

export interface Handover {
  id: number;
  session_id: string;
  created_at: string;
  pointer: string;
  text: string;
}

export type IssueKind = "issue" | "bookmark";
/** Stored states of a flagged issue; the Issues view words them as Open, In a session, Filed as issue, Resolved. */
export type IssueStatus = "open" | "started" | "written" | "closed";

/** A session linked to an issue, with its title and status as its Timeline card shows them. */
export interface IssueSession {
  session_id: string;
  role: "found" | "working";
  linked_at: string;
  title: string;
  status: LiveStatus;
  status_label: string;
  project: string;
}

export interface FlaggedIssue {
  id: number;
  kind: IssueKind;
  title: string;
  description: string;
  repo: string;
  status: IssueStatus;
  created_at: string;
  updated_at: string;
  issue_url: string;
  sessions: IssueSession[];
  found_in: string | null;
}

/** What `POST /api/issues/draft` makes from a note: no model is called. */
export interface IssueDraft {
  title: string;
  prompt: string;
  issue_body: string;
}

export interface FlagIssueRequest {
  kind: IssueKind;
  title: string;
  description: string;
  repo: string;
  session_id?: string;
}

export interface IssueStartRequest {
  target_id: string;
  prompt: string;
  new_worktree?: NewWorktree;
}

export interface IssueWriteRequest {
  target_id: string;
  title: string;
  body: string;
}
