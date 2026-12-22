/** Shapes shared by the main process, the preload bridge and the renderer. Types only. */

/** The subset of `GET /api/live`'s per-session payload the widget uses. `LiveState` adds
 *  `relayHookSeen`, read from `/api/meta`: auto-approve is offered only once it is true. */
/** Time since the session started or was last compacted: `ok` under 45 min, `should` up to 55, `needs` beyond. */
export type CompactState = 'ok' | 'should' | 'needs'

/** The one set of session statuses, repeated here because the widget imports nothing from the web app. */
export type SessionStatus =
  | 'working'
  | 'working-in-background'
  | 'needs-you'
  | 'your-turn'
  | 'handed-over'
  | 'ended'

export interface LiveSession {
  session_id: string
  project: string
  git_branch: string
  /** `label` is built by the server (`claude_context.format_context`) and shown verbatim. */
  context: { label: string } | null
  /** The server's compact grade; null when the session has no known start time. */
  compact: { state: CompactState; since: string } | null
  /** The typed status the API computes (`api/app/domain/session_status.py`); absent when the registry word is not a listed one. */
  status?: SessionStatus | null
  /** The status as words, such as "Needs permission"; absent with no status. */
  status_label?: string | null
  /** The registry's own word; the widget never shows it. */
  status_raw?: string | null
  /** Whole minutes of transcript silence on a working session past the Quiet threshold, else null. */
  quiet_minutes: number | null
  /** How the session runs, from the registry: `bg` marks a background session with no window. */
  kind: string
  /** Only its presence matters; the widget never reads or shows the prompt itself. */
  pending_decision: unknown | null
  /** Whether the backend approves this session's plain permission prompts by itself. */
  auto_approve: boolean
}

export type LiveState =
  | { state: 'online'; sessions: LiveSession[]; relayHookSeen: boolean }
  | { state: 'offline' }

export type OpenRepoResult = 'opened' | 'ended' | 'failed'

/** One reminder that is due, from `GET /api/notes/due`. `overdue` is true when it was due on an earlier day. */
export interface DueReminder {
  id: number
  text: string
  overdue: boolean
}

/** The two Snooze choices the backend accepts: one hour, or tomorrow at 08:00. */
export type SnoozeUntil = 'hour' | 'tomorrow'

export type RemoteStep = 'docker' | 'frontend' | 'gateway'

/** The backend's Remote mode as the widget needs it. `unavailable` means the backend cannot be
 *  reached or answered something unreadable, so the toggle has nothing to act on. */
export type RemoteStatus =
  | { state: 'unavailable' }
  | { state: 'off' }
  | { state: 'starting'; step: RemoteStep | null }
  | { state: 'ready'; expiresAt: string | null }
  | { state: 'failed'; reason: string }

/** The sign-in code for another device. It holds the access token, so it lives only in the main
 *  process and the tooltip: never stored, never logged. */
export interface RemoteQr {
  /** An SVG on an opaque white square. */
  svg: string
  /** The gateway's address without the token. */
  displayUrl: string
}

/** One project's repo info as `GET /api/projects/repos` reports it. Everything but `path` is null
 *  when unknown: no remote, a host other than GitHub, or counts that could not be read. */
export interface ProjectRepo {
  path: string
  host: string | null
  issues: number | null
  prs: number | null
}

/** One row of the projects tooltip. A count is null when it could not be read. */
export interface ProjectRow {
  name: string
  source: string
  issues: number | null
  prs: number | null
}

/** What the Remote status tooltip window draws. Built in the main process; the page only renders it. */
export type TooltipContent =
  | { kind: 'message'; text: string }
  | { kind: 'qr'; svg: string; displayUrl: string; timeLeft: string | null }
  | { kind: 'projects'; rows: ProjectRow[]; more: number }

/** What the tooltip window's preload exposes to its page as `window.tooltip`. */
export interface TooltipBridge {
  onContent(callback: (content: TooltipContent) => void): void
}

/** The chimes' AFK switch as the main process reads it from the flag file on each poll, so it
 *  needs no backend. `installed` is whether the chime hook's script is on disk: the button is
 *  hidden without it. `minutesLeft` is meaningful only while `on`. */
export interface AfkState {
  installed: boolean
  on: boolean
  minutesLeft: number
}

/** Where the break window is: waiting for Start, playing, or at the end of a workout. */
export type BreakStage = 'idle' | 'playing' | 'finished'

/** A workout as the break page gets it: names and `ledger-workout:` URLs, never file paths. */
export type BreakWorkout =
  | { kind: 'video'; name: string; src: string }
  | { kind: 'images'; name: string; images: Array<{ src: string; seconds: number }> }

/** The one message the main process sends the break page. `workout` is null when no valid
 *  workout exists; `notes` say why workouts were left out. */
export interface BreakState {
  workout: BreakWorkout | null
  stage: BreakStage
  notes: string[]
}

/** The time to the next break as the list window's top bar draws it. `paused` is true while AFK is on. */
export interface BreakCountdown {
  remainingSeconds: number
  paused: boolean
}

/** What the break window's preload exposes to its page as `window.breakWindow`. */
export interface BreakBridge {
  onState(callback: (state: BreakState) => void): void
  /** Start (or play again). */
  start(): void
  /** Pick another workout, which waits for Start. */
  skip(): void
  close(): void
  /** The page has shown the last image or the video has ended. */
  finished(): void
}

/** What the usage window's preload exposes to its page as `window.usage`. The page makes no other
 *  call: it reads nothing from the backend. */
export interface UsageBridge {
  /** Closes the usage window. */
  close(): void
}

/** What the More menu window's preload exposes to its page as `window.menu`. */
export interface MenuBridge {
  /** The chimes' AFK switch, pushed on each poll and when the menu first loads. */
  onAfk(callback: (afk: AfkState) => void): void
  /** The widget's background opacity, 0.1 to 1, pushed when it changes and when the menu first loads. */
  onOpacity(callback: (opacity: number) => void): void
  /** The copy's kind, version and commit for the read-only last line, pushed when the menu opens and
   *  again when main has asked the backend. */
  onInstance(callback: (instance: InstanceInfo) => void): void
  /** Switches the chimes' AFK flag; resolves false when the flag file could not be changed. */
  setAfk(enabled: boolean): Promise<boolean>
  /** Asks main to step the widget's opacity by 10 points: -1 for more transparent, 1 for less. */
  stepOpacity(direction: 1 | -1): void
  /** Opens the dashboard; main closes the menu. */
  openLedger(): void
  /** The pointer entered or left Open the Ledger, which shows the projects tooltip beside the menu. */
  ledgerHover(hovering: boolean): void
  /** Opens the mock usage window; main closes the menu. */
  openUsage(): void
  /** The height the page needs; main sizes the menu window to it. */
  setHeight(height: number): void
}

/** Which copy this widget belongs to: the installed release or a checkout. */
export type Role = 'stable' | 'dev'

/** The `instance` object of `/api/meta`, and what the menu page gets for its version line. A
 *  `stable` copy with a null version has a release file that could not be read. */
export interface InstanceInfo {
  role: Role
  version: string | null
  commit: string | null
  /** False when the backend has not answered yet, so a missing version is not called unreadable. Only the menu push sets it. */
  answered?: boolean
}

/** What the preload bridge exposes to the renderer as `window.widget`. */
export interface WidgetBridge {
  /** The copy's role, so the header can mark a dev widget. */
  getRole(): Promise<Role>
  onState(callback: (state: LiveState) => void): void
  onBreakCountdown(callback: (countdown: BreakCountdown) => void): void
  onCollapsed(callback: (collapsed: boolean) => void): void
  onOpacity(callback: (opacity: number) => void): void
  /** Whether the More menu is open, pushed by the main process, which owns that state. */
  onMenuState(callback: (open: boolean) => void): void
  /** Asks the main process to open the More menu, or to close it when it is open. */
  toggleMenu(): void
  /** The height the window needs to show its content; the main process resizes to it. */
  setContentHeight(height: number): void
  onRemote(callback: (status: RemoteStatus) => void): void
  /** Asks the backend to turn Remote mode on or off; the new state arrives through `onRemote`. */
  setRemote(enabled: boolean): void
  /** The pointer entered or left the Remote button, which shows the Remote status tooltip. */
  remoteHover(hovering: boolean): void
  /** Switches one session's auto-approve; resolves false when the backend refused or was unreachable.
   *  The new state arrives with the next poll. */
  setAutoApprove(sessionId: string, enabled: boolean): Promise<boolean>
  openSession(sessionId: string): Promise<OpenRepoResult>
  toggleCollapse(): void
  /** The due reminders, pushed on each poll of `GET /api/notes/due`; an empty list when none or the backend is offline. */
  onReminders(callback: (reminders: DueReminder[]) => void): void
  /** Marks a reminder done; resolves false when the backend refused or was unreachable. */
  doneReminder(id: number): Promise<boolean>
  /** Snoozes a reminder; resolves false when the backend refused or was unreachable. */
  snoozeReminder(id: number, until: SnoozeUntil): Promise<boolean>
}
