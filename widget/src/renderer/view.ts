import type { AfkState, BreakCountdown, DueReminder, LiveSession, LiveState, RemoteStatus, SnoozeUntil } from '../shared/types'

/** Header text: the one-line summary shown both expanded and as the collapsed pill. */
export function summaryText(state: LiveState | null): string {
  if (!state) return 'Connecting...'
  if (state.state === 'offline') return 'Offline'
  const count = state.sessions.length
  if (count === 0) return 'No live sessions'
  const pending = state.sessions.filter((s) => s.pending_decision).length
  return pending > 0 ? `${count} live · ${pending} pending` : `${count} live`
}

/** The Remote toggle's hover text: what it is now and what a click does. */
export function remoteTitle(status: RemoteStatus): string {
  switch (status.state) {
    case 'unavailable':
      return 'Remote mode (backend offline)'
    case 'off':
      return 'Turn Remote mode on'
    case 'starting':
      return 'Starting Remote mode... click to cancel'
    case 'ready':
      return 'Remote mode is on. Click to turn it off'
    case 'failed':
      return `Remote mode could not start: ${status.reason}. Click to try again`
  }
}

/** The AFK button's hover text: what a click does and, while on, the time left. */
export function afkTitle(afk: AfkState): string {
  if (!afk.on) return 'Turn on AFK: play the chime sounds even while you are using the PC'
  const minutes = afk.minutesLeft === 1 ? '1 minute' : `${afk.minutesLeft} minutes`
  return `AFK is on for ${minutes} more. Click to turn it off`
}

const SECONDS_PER_MINUTE = 60

/** The countdown's text as `m:ss`, such as `42:10` or `0:00`. */
export function countdownText(remainingSeconds: number): string {
  const total = Math.max(0, Math.floor(remainingSeconds))
  const seconds = total % SECONDS_PER_MINUTE
  return `${Math.floor(total / SECONDS_PER_MINUTE)}:${String(seconds).padStart(2, '0')}`
}

/** The countdown's hover text, such as `Next break in 42 min 10 s`; it says so while AFK holds it. */
export function countdownTitle(countdown: BreakCountdown): string {
  const total = Math.max(0, Math.floor(countdown.remainingSeconds))
  const text = `Next break in ${Math.floor(total / SECONDS_PER_MINUTE)} min ${total % SECONDS_PER_MINUTE} s`
  return countdown.paused ? `${text} (paused, AFK on)` : text
}

/** Sparkline segments kept in a row; the label's trailing glyphs are the newest responses. */
export const SPARK_SEGMENTS = 15

/** The server's context label with its trailing sparkline cut to the latest segments. */
export function trimSparkline(label: string, max = SPARK_SEGMENTS): string {
  const match = label.match(/[▁-█]+$/u)
  if (!match || match[0].length <= max) return label
  return label.slice(0, match.index) + match[0].slice(-max)
}

export type RowTint = 'pending' | 'done' | 'quiet'

/** The tint for a row, from the API's typed status: Needs you is warm, a Quiet running session is
 *  amber, Your turn and Handed over are green, everything else keeps the default look. Nothing is red. */
export function rowTint(session: LiveSession): RowTint | null {
  if (session.pending_decision || session.status === 'needs-you') return 'pending'
  if (session.quiet_minutes !== null && session.quiet_minutes !== undefined) return 'quiet'
  if (session.status === 'your-turn' || session.status === 'handed-over') return 'done'
  return null
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Path data per icon (the session-status design's set), drawn 12 px, so colour is never the only cue. */
const ICON_PATHS = {
  background: ['m12 3 9 5-9 5-9-5 9-5z', 'm3 13 9 5 9-5'],
  needs: ['M12 7v5l3 2'],
  turn: ['M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  quiet: ['M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'M12 9v4M12 17h.01'],
} as const

type IconName = keyof typeof ICON_PATHS

/** The small icon span beside a row's name; `label` is its hover text and accessible name. */
function statusIcon(doc: Document, icon: IconName, label: string): HTMLElement {
  const wrap = el(doc, 'span', 'status-icon')
  wrap.title = label
  wrap.setAttribute('role', 'img')
  wrap.setAttribute('aria-label', label)
  const svg = doc.createElementNS(SVG_NS, 'svg')
  for (const [name, value] of Object.entries({
    width: '12', height: '12', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': '2.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) svg.setAttribute(name, value)
  if (icon === 'needs') {
    const circle = doc.createElementNS(SVG_NS, 'circle')
    for (const [name, value] of Object.entries({ cx: '12', cy: '12', r: '9' })) circle.setAttribute(name, value)
    svg.append(circle)
  }
  for (const d of ICON_PATHS[icon]) {
    const path = doc.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  wrap.append(svg)
  return wrap
}

/** What a row adds after its name for the session's status: an icon for Needs you, Your turn,
 *  Working in background and Quiet, or the "Quiet N min" words.
 *  Plain working rows and rows with no status add nothing. */
function statusExtras(doc: Document, session: LiveSession): HTMLElement[] {
  const extras: HTMLElement[] = []
  const quiet = session.quiet_minutes
  if (quiet !== null && quiet !== undefined) {
    const text = `Quiet for ${quiet} min`
    extras.push(statusIcon(doc, 'quiet', text), el(doc, 'span', 'quiet-words', `Quiet ${quiet} min`))
  } else if (session.pending_decision || session.status === 'needs-you') {
    extras.push(statusIcon(doc, 'needs', session.status_label || 'Needs you'))
  } else if (session.status === 'working-in-background') {
    extras.push(statusIcon(doc, 'background', session.status_label || 'Working in background'))
  } else if (session.status === 'your-turn' || session.status === 'handed-over') {
    extras.push(statusIcon(doc, 'turn', session.status_label || 'Your turn'))
  }
  return extras
}

/** The dot left of a row: green, amber or red by the session's compact grade, hollow while the
 *  session is idle. A session with no grade gets an invisible placeholder so names stay aligned. */
function compactDot(doc: Document, session: LiveSession): HTMLElement {
  const dot = el(doc, 'span', 'compact-dot')
  const state = session.compact?.state
  dot.classList.add(state ? `compact-${state}` : 'compact-none')
  if (state && (session.status === 'your-turn' || session.status === 'handed-over')) dot.classList.add('idle')
  return dot
}

const el = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** The auto-approve button's hover text: what it is now and what a click does. */
export function autoApproveTitle(on: boolean): string {
  return on
    ? 'Auto-approve is on: permission prompts are approved for you. Click to turn it off'
    : "Turn on auto-approve: approve this session's permission prompts for me"
}

/** The `kind` the backend reports for a background session. */
const BACKGROUND_KIND = 'bg'

export interface RowActions {
  onOpen: (sessionId: string) => void
  onAutoApprove: (sessionId: string, enabled: boolean) => void
}

/** A row is a wrapper holding two sibling buttons (a button cannot nest in a button): the one that
 *  opens the repo window, which fills the row, and, once the relay hook has been seen, the
 *  auto-approve button at its right end. */
function renderRow(doc: Document, session: LiveSession, showAutoApprove: boolean, actions: RowActions): HTMLElement {
  const row = el(doc, 'div', 'row')
  row.dataset.sessionId = session.session_id
  const open = el(doc, 'button', 'row-open')
  open.type = 'button'

  const name = el(doc, 'span', 'name', session.project)
  if (session.git_branch) name.append(el(doc, 'span', 'branch', session.git_branch))
  if (session.kind === BACKGROUND_KIND) {
    const pill = el(doc, 'span', 'kind-pill', 'bg')
    pill.title = 'Background session, no window'
    name.append(pill)
  }

  // The server's own label (size, growth marker, sparkline); only the sparkline is shortened. `--` when unknown.
  const context = el(doc, 'span', 'ctx', trimSparkline(session.context?.label || '--'))

  open.append(compactDot(doc, session), name, ...statusExtras(doc, session), context)
  open.addEventListener('click', () => actions.onOpen(session.session_id))
  row.append(open)
  if (showAutoApprove) {
    const auto = el(doc, 'button', 'auto-approve', 'Auto')
    auto.type = 'button'
    auto.setAttribute('aria-pressed', String(session.auto_approve))
    auto.title = autoApproveTitle(session.auto_approve)
    auto.addEventListener('click', () => actions.onAutoApprove(session.session_id, !session.auto_approve))
    row.append(auto)
  }
  const tint = rowTint(session)
  if (tint) row.classList.add(tint)
  return row
}

export interface ReminderActions {
  onDone: (id: number) => void
  onSnooze: (id: number, until: SnoozeUntil) => void
}

const SNOOZE_CHOICES: ReadonlyArray<{ until: SnoozeUntil; label: string }> = [
  { until: 'hour', label: '1 hour' },
  { until: 'tomorrow', label: 'Tomorrow 08:00' },
]

const reminderButton = (doc: Document, text: string, onClick: () => void): HTMLButtonElement => {
  const button = el(doc, 'button', 'reminder-button', text)
  button.type = 'button'
  button.addEventListener('click', onClick)
  return button
}

/** One reminder line: its label, its text, Done and Snooze. Snooze swaps itself for the two choices. */
function renderReminder(doc: Document, reminder: DueReminder, actions: ReminderActions): HTMLElement {
  const line = el(doc, 'div', 'reminder')
  line.dataset.reminderId = String(reminder.id)
  const label = el(doc, 'span', 'reminder-label', reminder.overdue ? 'Overdue' : 'Due today')
  const text = el(doc, 'span', 'reminder-text', reminder.text)
  text.title = reminder.text
  const buttons = el(doc, 'span', 'reminder-actions')
  const done = reminderButton(doc, 'Done', () => actions.onDone(reminder.id))
  const snooze = reminderButton(doc, 'Snooze', () => {
    const choices = SNOOZE_CHOICES.map(({ until, label: choice }) =>
      reminderButton(doc, choice, () => actions.onSnooze(reminder.id, until)),
    )
    buttons.replaceChildren(...choices)
  })
  buttons.append(done, snooze)
  line.append(label, text, buttons)
  return line
}

/** Replaces the reminder lines; an empty list leaves the area empty (and hidden by CSS). */
export function renderReminders(container: HTMLElement, reminders: DueReminder[], actions: ReminderActions): void {
  const doc = container.ownerDocument
  container.replaceChildren(...reminders.map((reminder) => renderReminder(doc, reminder, actions)))
}

/** Replaces the list area's content for the given state. Offline never shows rows. */
export function renderBody(body: HTMLElement, state: LiveState | null, actions: RowActions): void {
  const doc = body.ownerDocument
  body.replaceChildren()
  if (!state) return
  if (state.state === 'offline') {
    body.append(el(doc, 'p', 'empty offline', 'Backend is offline. Retrying...'))
    return
  }
  if (state.sessions.length === 0) {
    body.append(el(doc, 'p', 'empty', 'No live sessions'))
    return
  }
  for (const session of state.sessions) body.append(renderRow(doc, session, state.relayHookSeen, actions))
}
