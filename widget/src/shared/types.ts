/** Shapes shared by the main process, the preload bridge and the renderer. Types only. */

/** The subset of `GET /api/live`'s per-session payload the widget uses. `LiveState` adds
 *  `relayHookSeen`, read from `/api/meta`: auto-approve is offered only once it is true. */
/** Time since the session started or was last compacted: `ok` under 45 min, `should` up to 55, `needs` beyond. */
export type CompactState = 'ok' | 'should' | 'needs'

export interface LiveSession {
  session_id: string
  project: string
  git_branch: string
  /** `label` is built by the server (`claude_context.format_context`) and shown verbatim. */
  context: { label: string } | null
  /** The server's compact grade; null when the session has no known start time. */
  compact: { state: CompactState; since: string } | null
  /** The session registry's state: `busy` while running, `idle` once the turn has finished. */
  status: string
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

/** Which copy this widget belongs to: the installed release or a checkout. */
export type Role = 'stable' | 'dev'

/** What the preload bridge exposes to the renderer as `window.widget`. */
export interface WidgetBridge {
  /** The copy's role, so the header can mark a dev widget. */
  getRole(): Promise<Role>
  onState(callback: (state: LiveState) => void): void
  onAfk(callback: (afk: AfkState) => void): void
  onBreakCountdown(callback: (countdown: BreakCountdown) => void): void
  /** Switches the chimes' AFK flag on or off; resolves false when the flag file could not be changed.
   *  The new state arrives through `onAfk`. */
  setAfk(enabled: boolean): Promise<boolean>
  onCollapsed(callback: (collapsed: boolean) => void): void
  onOpacity(callback: (opacity: number) => void): void
  setOpacity(opacity: number): void
  /** The height the window needs to show its content; the main process resizes to it. */
  setContentHeight(height: number): void
  onRemote(callback: (status: RemoteStatus) => void): void
  /** Asks the backend to turn Remote mode on or off; the new state arrives through `onRemote`. */
  setRemote(enabled: boolean): void
  /** The pointer entered or left the Ledger button, which shows the projects tooltip. */
  ledgerHover(hovering: boolean): void
  /** The pointer entered or left the Remote button, which shows the Remote status tooltip. */
  remoteHover(hovering: boolean): void
  /** Switches one session's auto-approve; resolves false when the backend refused or was unreachable.
   *  The new state arrives with the next poll. */
  setAutoApprove(sessionId: string, enabled: boolean): Promise<boolean>
  openSession(sessionId: string): Promise<OpenRepoResult>
  openLedger(): void
  toggleCollapse(): void
}
