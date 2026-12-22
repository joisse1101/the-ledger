import type { LiveState, SnoozeUntil, WidgetBridge } from '../shared/types'
import { countdownText, countdownTitle, remoteTitle, renderBody, renderReminders, summaryText } from './view.js'

const NOTE_MS = 3000
const MAX_ROWS = 10
const BODY_BORDER = 2 // the 1px border above and below, which offsetHeight of the children excludes

/** Wires the page to the preload bridge. `doc` must contain #summary, #dev-mark, #body, #note, #countdown, #reminders, #remote, #more, #collapse. */
export function mount(doc: Document, bridge: WidgetBridge): void {
  const byId = (id: string) => doc.getElementById(id) as HTMLElement
  const summary = byId('summary')
  const body = byId('body')
  const note = byId('note')
  const reminders = byId('reminders')
  let state: LiveState | null = null
  let noteTimer: ReturnType<typeof setTimeout> | undefined

  // The window is as tall as its header, up to MAX_ROWS rows and the note; more rows scroll.
  const reportHeight = () => {
    const bar = byId('summary').parentElement as HTMLElement
    const rows = body.children
    // Measure to the last visible row, not body.scrollHeight: the list stretches to fill the window,
    // so its scrollHeight never drops below the current height and the window could not shrink.
    const lastRow = rows[Math.min(rows.length, MAX_ROWS) - 1] as HTMLElement | undefined
    const listHeight = lastRow ? lastRow.offsetTop + lastRow.offsetHeight - body.offsetTop : 0
    bridge.setContentHeight(BODY_BORDER + bar.offsetHeight + reminders.offsetHeight + listHeight + note.offsetHeight)
  }

  const showNote = (text: string) => {
    note.textContent = text
    reportHeight()
    clearTimeout(noteTimer)
    noteTimer = setTimeout(() => {
      note.textContent = ''
      reportHeight()
    }, NOTE_MS)
  }

  const onOpen = async (sessionId: string) => {
    const result = await bridge.openSession(sessionId)
    if (result === 'ended') showNote('Session ended')
    else if (result === 'failed') showNote("Couldn't open the repo window")
  }

  const onAutoApprove = async (sessionId: string, enabled: boolean) => {
    if (!(await bridge.setAutoApprove(sessionId, enabled))) showNote("Couldn't change auto-approve")
  }

  const onReminderResult = async (done: Promise<boolean>, failure: string) => {
    if (!(await done)) showNote(failure)
  }
  const reminderActions = {
    onDone: (id: number) => void onReminderResult(bridge.doneReminder(id), "Couldn't mark the reminder done"),
    onSnooze: (id: number, until: SnoozeUntil) =>
      void onReminderResult(bridge.snoozeReminder(id, until), "Couldn't snooze the reminder"),
  }

  const render = () => {
    summary.textContent = summaryText(state)
    renderBody(body, state, { onOpen, onAutoApprove })
    reportHeight()
  }

  // Only a dev copy shows the mark; the role comes from the main process, so it is right offline.
  void bridge.getRole().then((role) => {
    byId('dev-mark').hidden = role !== 'dev'
  })
  bridge.onState((next) => {
    state = next
    render()
  })
  bridge.onReminders((due) => {
    renderReminders(reminders, due, reminderActions)
    reportHeight()
  })
  bridge.onCollapsed((collapsed) => {
    doc.body.classList.toggle('collapsed', collapsed)
    reportHeight()
  })
  // The More menu owns the opacity control; the page only draws the value main pushes.
  bridge.onOpacity((opacity) => doc.documentElement.style.setProperty('--bg-alpha', String(opacity)))
  // The break countdown: the main process owns the count and pushes it each second. The page only
  // draws it; the pill hides it with CSS while the pushes carry on.
  const countdown = byId('countdown')
  bridge.onBreakCountdown((next) => {
    countdown.textContent = countdownText(next.remainingSeconds)
    countdown.title = countdownTitle(next)
    if (next.paused) countdown.dataset.state = 'paused'
    else delete countdown.dataset.state
  })
  // Remote mode: one click turns it on (or retries after a failure), another turns it off, and
  // while it is starting a click cancels. The state comes back from the backend, not from here.
  const remote = byId('remote') as HTMLButtonElement
  let remoteOn = false
  bridge.onRemote((status) => {
    remoteOn = status.state === 'starting' || status.state === 'ready'
    remote.dataset.state = status.state
    remote.disabled = status.state === 'unavailable'
    remote.setAttribute('aria-checked', status.state === 'ready' ? 'true' : status.state === 'starting' ? 'mixed' : 'false')
    remote.title = remoteTitle(status)
  })
  remote.addEventListener('click', () => bridge.setRemote(!remoteOn))
  // The Remote button's hover shows Remote status and the sign-in code (main/remoteTooltip.ts).
  remote.addEventListener('mouseenter', () => bridge.remoteHover(true))
  remote.addEventListener('mouseleave', () => bridge.remoteHover(false))
  // More opens the menu window (AFK, opacity, Open the Ledger, ...). The main process owns whether
  // it is open and pushes that back, so the button never guesses.
  const more = byId('more')
  more.addEventListener('click', () => bridge.toggleMenu())
  bridge.onMenuState((open) => more.setAttribute('aria-expanded', String(open)))
  byId('collapse').addEventListener('click', () => bridge.toggleCollapse())
  render()
}
