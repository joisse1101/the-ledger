// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../src/renderer/app'
import { remoteTitle, summaryText, trimSparkline } from '../src/renderer/view'
import type { BreakCountdown, DueReminder, LiveSession, LiveState, OpenRepoResult, RemoteStatus, Role, WidgetBridge } from '../src/shared/types'

const session = (over: Partial<LiveSession> = {}): LiveSession => ({
  session_id: 's1',
  project: 'the-ledger',
  git_branch: 'main',
  context: { label: '394k ▲ +2.1k ▁▂▃▅' },
  compact: null,
  status: 'working',
  status_label: 'Working',
  status_raw: 'busy',
  quiet_minutes: null,
  kind: 'interactive',
  pending_decision: null,
  auto_approve: false,
  ...over,
})

function setup(openResult: OpenRepoResult = 'opened', autoApproveResult = true, role: Role = 'stable', reminderResult = true) {
  document.body.className = ''
  document.body.innerHTML = `
    <span id="summary"></span><span id="dev-mark" hidden>dev</span><span id="countdown"></span><button id="remote"></button><button id="more" aria-expanded="false"></button><button id="collapse"></button>
    <section id="reminders"></section><main id="body"></main><footer id="note"></footer>`
  let push!: (s: LiveState) => void
  let setCollapsed!: (c: boolean) => void
  let setOpacity!: (o: number) => void
  let pushRemote!: (s: RemoteStatus) => void
  let pushMenu!: (open: boolean) => void
  let pushCountdown!: (c: BreakCountdown) => void
  let pushReminders!: (r: DueReminder[]) => void
  const bridge: WidgetBridge = {
    getRole: vi.fn(async () => role),
    onState: (cb) => (push = cb),
    onCollapsed: (cb) => (setCollapsed = cb),
    openSession: vi.fn(async () => openResult),
    toggleCollapse: vi.fn(),
    onOpacity: (cb) => (setOpacity = cb),
    onRemote: (cb) => (pushRemote = cb),
    setRemote: vi.fn(),
    onBreakCountdown: (cb) => (pushCountdown = cb),
    onMenuState: (cb) => (pushMenu = cb),
    toggleMenu: vi.fn(),
    setAutoApprove: vi.fn(async () => autoApproveResult),
    remoteHover: vi.fn(),
    setContentHeight: vi.fn(),
    onReminders: (cb) => (pushReminders = cb),
    doneReminder: vi.fn(async () => reminderResult),
    snoozeReminder: vi.fn(async () => reminderResult),
  }
  mount(document, bridge)
  return { pushReminders: (r: DueReminder[]) => pushReminders(r), bridge, pushMenu: (open: boolean) => pushMenu(open), pushCountdown: (c: BreakCountdown) => pushCountdown(c), pushRemote: (s: RemoteStatus) => pushRemote(s), push: (s: LiveState) => push(s), setCollapsed: (c: boolean) => setCollapsed(c), setOpacity: (o: number) => setOpacity(o) }
}

const text = (selector: string) => document.querySelector(selector)?.textContent
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('dev mark', () => {
  const mark = () => document.getElementById('dev-mark') as HTMLElement

  it('shows the mark in the header when the role is dev', async () => {
    setup('opened', true, 'dev')
    await vi.advanceTimersByTimeAsync(0)
    expect(mark().hidden).toBe(false)
  })

  it('shows no mark when the role is stable', async () => {
    setup('opened', true, 'stable')
    await vi.advanceTimersByTimeAsync(0)
    expect(mark().hidden).toBe(true)
  })
})

describe('window height', () => {
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => session({ session_id: `s${i}` }))

  it('reports a height whenever the list changes', () => {
    const { bridge, push } = setup()
    vi.mocked(bridge.setContentHeight).mockClear()
    push({ state: 'online', relayHookSeen: false, sessions: rowsOf(2) })
    expect(bridge.setContentHeight).toHaveBeenCalledTimes(1)
  })

  it('stops growing at ten rows', () => {
    const { bridge, push } = setup()
    // jsdom does no layout, so give every row a 30px box stacked down the list.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(30)
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('row') ? Array.from(this.parentElement!.children).indexOf(this) * 30 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.children.length * 30
    })
    push({ state: 'online', relayHookSeen: false, sessions: rowsOf(10) })
    const atTen = vi.mocked(bridge.setContentHeight).mock.lastCall![0]
    push({ state: 'online', relayHookSeen: false, sessions: rowsOf(14) })
    expect(vi.mocked(bridge.setContentHeight).mock.lastCall![0]).toBe(atTen)
    vi.restoreAllMocks()
  })
})

describe('rows', () => {
  it('shows project, branch and the server label verbatim', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session()] })
    expect(text('.name')).toBe('the-ledgermain')
    expect(text('.branch')).toBe('main')
    expect(text('.ctx')).toBe('394k ▲ +2.1k ▁▂▃▅')
  })

  it('keeps only the latest sparkline segments and leaves the rest of the label alone', () => {
    expect(trimSparkline('394k ▲ +2.1k ▁▂▃▄▅▆▇█▁▂▃▄▅▆▇█▁▂▃▄')).toBe('394k ▲ +2.1k ▆▇█▁▂▃▄▅▆▇█▁▂▃▄')
    expect(trimSparkline('394k ▲ +2.1k ▁▂▃')).toBe('394k ▲ +2.1k ▁▂▃')
    expect(trimSparkline('42k')).toBe('42k')
  })

  it('shows -- when the context is unavailable and leaves other rows alone', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ context: null }), session({ session_id: 's2', context: { label: '42k' } })] })
    const labels = [...document.querySelectorAll('.ctx')].map((n) => n.textContent)
    expect(labels).toEqual(['--', '42k'])
  })

  it('shows no percentage or limit text for any row', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session(), session({ session_id: 's2', context: null, pending_decision: { id: 'p' } })] })
    expect(document.body.textContent).not.toMatch(/%|limit|window|of \d/i)
  })
})

describe('pending row', () => {
  it('tints the row but never shows the prompt content or controls', () => {
    const { push } = setup()
    const decision = { id: 'p1', tool_name: 'Bash', tool_input: { command: 'rm -rf secret' } }
    push({ state: 'online', relayHookSeen: false, sessions: [session({ pending_decision: decision })] })
    expect(document.querySelector('.row.pending')).not.toBeNull()
    expect(document.querySelector('.badge')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Bash|rm -rf|secret|pending decision/)
    expect(document.querySelectorAll('.row input, .row textarea, .row button:not(.row-open, .auto-approve)')).toHaveLength(0)
    expect(text('#summary')).toBe('1 live · 1 pending')
  })

  it('leaves the row untinted when nothing is pending', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session()] })
    expect(document.querySelector('.row.pending')).toBeNull()
  })
})

describe('status tint', () => {
  it.each(['your-turn', 'handed-over'] as const)('marks a %s session as done', (status) => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ status })] })
    expect(document.querySelector('.row.done')).not.toBeNull()
  })

  it('marks a session that needs you with the pending tint and its icon', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ status: 'needs-you', status_label: 'Needs permission' })] })
    expect(document.querySelector('.row.pending')).not.toBeNull()
    expect(document.querySelector('.status-icon')!.getAttribute('aria-label')).toBe('Needs permission')
  })

  it.each(['working', 'ended'] as const)('leaves a %s session untinted, never red', (status) => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ status })] })
    expect(document.querySelector('.row.done, .row.error, .row.pending, .row.quiet')).toBeNull()
  })

  it('leaves a session working in the background untinted and gives it the layered icon', () => {
    const { push } = setup()
    push({
      state: 'online', relayHookSeen: false,
      sessions: [session({ status: 'working-in-background', status_label: 'Working in background', status_raw: 'shell' })],
    })
    expect(document.querySelector('.row.done, .row.error, .row.pending, .row.quiet')).toBeNull()
    expect(document.querySelector('.status-icon')!.getAttribute('aria-label')).toBe('Working in background')
    expect(document.querySelector('.kind-pill')).toBeNull()
  })

  it('leaves a row with no status untinted, with no icon, word or raw text', () => {
    const { push } = setup()
    push({
      state: 'online', relayHookSeen: false,
      sessions: [session({ status: null, status_label: null, status_raw: 'sleeping' })],
    })
    expect(document.querySelector('.row.done, .row.error, .row.pending, .row.quiet')).toBeNull()
    expect(document.querySelector('.status-icon, .quiet-words')).toBeNull()
    expect(document.querySelector('.row')!.textContent).not.toContain('sleeping')
  })

  it('tints a quiet session amber with the count and a warning icon, not red', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ quiet_minutes: 32 })] })
    expect(document.querySelector('.row.quiet')).not.toBeNull()
    expect(document.querySelector('.row.error')).toBeNull()
    expect(document.querySelector('.quiet-words')!.textContent).toBe('Quiet 32 min')
    expect(document.querySelector('.status-icon')!.getAttribute('aria-label')).toBe('Quiet for 32 min')
  })

  it.each(['your-turn', 'working'] as const)('shows a pending prompt over a %s status', (status) => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ status, pending_decision: { id: 'p' } })] })
    expect(document.querySelector('.row.pending')).not.toBeNull()
    expect(document.querySelector('.row.done, .row.error')).toBeNull()
  })

  it('has no red status styling', () => {
    expect(readFileSync(resolve(__dirname, '../src/renderer/style.css'), 'utf8')).not.toMatch(/\.row\.error|--error-/)
  })
})

describe('compact dot', () => {
  const grade = (state: 'ok' | 'should' | 'needs') => ({ state, since: '2026-10-19T11:00:00+00:00' })
  const dot = () => document.querySelector('.row .compact-dot') as HTMLElement

  it.each(['ok', 'should', 'needs'] as const)('shows a filled %s dot at the left of the row', (state) => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ compact: grade(state) })] })
    expect(dot().classList.contains(`compact-${state}`)).toBe(true)
    expect(dot().classList.contains('idle')).toBe(false)
    expect(dot().textContent).toBe('')
    expect(document.querySelector('.row-open')!.firstElementChild).toBe(dot())
  })

  it('draws a hollow dot for an idle session', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ status: 'your-turn', compact: grade('needs') })] })
    expect(dot().classList.contains('compact-needs')).toBe(true)
    expect(dot().classList.contains('idle')).toBe(true)
  })

  it('keeps an invisible placeholder for a session with no grade', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ compact: null })] })
    expect(dot().classList.contains('compact-none')).toBe(true)
  })

  it('still opens the repo when the dot is clicked', () => {
    const { push, bridge } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ compact: grade('should') })] })
    dot().click()
    expect(bridge.openSession).toHaveBeenCalledWith('s1')
  })
})

describe('row tints and transparency', () => {
  it.each(['pending', 'done', 'quiet'])('lets the %s tint follow the window transparency', (tint) => {
    const css = readFileSync(resolve(__dirname, '../src/renderer/style.css'), 'utf8')
    const rule = css.split(/\r?\n/).find((line) => line.startsWith(`.row.${tint}, `))!
    expect(rule).toContain('var(--bg-alpha)')
  })
})

describe('empty and offline states', () => {
  it('says there are no live sessions', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [] })
    expect(text('.empty')).toBe('No live sessions')
    expect(document.querySelector('.row')).toBeNull()
  })

  it('shows offline with no rows, even right after rows were shown', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session()] })
    push({ state: 'offline' })
    expect(document.querySelector('.row')).toBeNull()
    expect(text('.offline')).toMatch(/offline/i)
    expect(text('#summary')).toBe('Offline')
  })

  it('recovers when the backend returns', () => {
    const { push } = setup()
    push({ state: 'offline' })
    push({ state: 'online', relayHookSeen: false, sessions: [session()] })
    expect(document.querySelectorAll('.row')).toHaveLength(1)
    expect(document.querySelector('.offline')).toBeNull()
  })
})

describe('summaryText', () => {
  it('covers each state', () => {
    expect(summaryText(null)).toBe('Connecting...')
    expect(summaryText({ state: 'online', relayHookSeen: false, sessions: [session(), session()] })).toBe('2 live')
  })
})

describe('clicks', () => {
  it('opens the clicked session', async () => {
    const { push, bridge } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ session_id: 'abc' })] })
    ;(document.querySelector('.row-open') as HTMLElement).click()
    expect(bridge.openSession).toHaveBeenCalledWith('abc')
  })

  it('shows a transient note when the session ended', async () => {
    const { push } = setup('ended')
    push({ state: 'online', relayHookSeen: false, sessions: [session()] })
    ;(document.querySelector('.row-open') as HTMLElement).click()
    await vi.advanceTimersByTimeAsync(0)
    expect(text('#note')).toBe('Session ended')
    await vi.advanceTimersByTimeAsync(3500)
    expect(text('#note')).toBe('')
  })

  it('shows a generic note on failure and keeps working', async () => {
    const { push } = setup('failed')
    push({ state: 'online', relayHookSeen: false, sessions: [session()] })
    ;(document.querySelector('.row-open') as HTMLElement).click()
    await vi.advanceTimersByTimeAsync(0)
    expect(text('#note')).toMatch(/Couldn't open/)
    expect(document.querySelectorAll('.row')).toHaveLength(1)
  })
})

describe('background pill', () => {
  const pills = () => document.querySelectorAll('.kind-pill')

  it('shows a bg pill with its hover text after the branch for a background session', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ kind: 'bg' })] })
    expect(pills()).toHaveLength(1)
    expect(pills()[0].textContent).toBe('bg')
    expect((pills()[0] as HTMLElement).title).toBe('Background session, no window')
    expect(pills()[0].previousElementSibling?.className).toBe('branch')
  })

  it('shows no pill for an interactive session', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ kind: 'interactive' })] })
    expect(pills()).toHaveLength(0)
  })

  it('shows no pill for an unknown kind', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ kind: 'something-new' })] })
    expect(pills()).toHaveLength(0)
  })
})

describe('auto-approve button', () => {
  const hookSeen = (sessions: LiveSession[]): LiveState => ({ state: 'online', relayHookSeen: true, sessions })
  const autoButton = () => document.querySelector('.auto-approve') as HTMLButtonElement

  it('is not offered before the relay hook has been seen', () => {
    const { push } = setup()
    push({ state: 'online', relayHookSeen: false, sessions: [session({ auto_approve: true })] })
    expect(autoButton()).toBeNull()
  })

  it('sits beside the open button inside the row, never nested in it', () => {
    const { push } = setup()
    push(hookSeen([session()]))
    const row = document.querySelector('.row') as HTMLElement
    expect(autoButton().parentElement).toBe(row)
    expect(row.lastElementChild).toBe(autoButton())
    expect(document.querySelector('.row-open .auto-approve')).toBeNull()
  })

  it('shows whether auto-approve is on', () => {
    const { push } = setup()
    push(hookSeen([session({ auto_approve: true })]))
    expect(autoButton().getAttribute('aria-pressed')).toBe('true')
    expect(autoButton().title).toMatch(/is on/)
    push(hookSeen([session({ auto_approve: false })]))
    expect(autoButton().getAttribute('aria-pressed')).toBe('false')
    expect(autoButton().title).toMatch(/Turn on/)
  })

  it('asks for the opposite state and does not open the repo window', () => {
    const { push, bridge } = setup()
    push(hookSeen([session({ session_id: 'abc', auto_approve: false })]))
    autoButton().click()
    expect(bridge.setAutoApprove).toHaveBeenCalledWith('abc', true)
    expect(bridge.openSession).not.toHaveBeenCalled()

    push(hookSeen([session({ session_id: 'abc', auto_approve: true })]))
    autoButton().click()
    expect(bridge.setAutoApprove).toHaveBeenLastCalledWith('abc', false)
  })

  it('follows the next poll rather than flipping by itself', async () => {
    const { push } = setup()
    push(hookSeen([session({ auto_approve: false })]))
    autoButton().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(autoButton().getAttribute('aria-pressed')).toBe('false')
  })

  it('shows a note when the backend refused', async () => {
    const { push } = setup('opened', false)
    push(hookSeen([session()]))
    autoButton().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(text('#note')).toMatch(/Couldn't change auto-approve/)
  })

  it('leaves a pending row with no other controls', () => {
    const { push } = setup()
    push(hookSeen([session({ pending_decision: { id: 'p1' } })]))
    expect(document.querySelectorAll('.row button')).toHaveLength(2)
  })
})

describe('toolbar', () => {
  it('forwards the collapse click and mirrors the collapsed state', () => {
    const { bridge, setCollapsed } = setup()
    ;(document.getElementById('collapse') as HTMLElement).click()
    expect(bridge.toggleCollapse).toHaveBeenCalled()
    setCollapsed(true)
    expect(document.body.classList.contains('collapsed')).toBe(true)
    setCollapsed(false)
    expect(document.body.classList.contains('collapsed')).toBe(false)
  })

  it('holds exactly the countdown, Remote, More and collapse, in that order', () => {
    const page = new DOMParser().parseFromString(readFileSync(resolve(__dirname, '../src/renderer/index.html'), 'utf8'), 'text/html')
    const controls = [...page.querySelectorAll('.actions > *')].map((node) => node.id)
    expect(controls).toEqual(['countdown', 'remote', 'more', 'collapse'])
    for (const gone of ['fade', 'solid', 'afk', 'ledger']) expect(page.getElementById(gone)).toBeNull()
  })

  it('makes Remote, More and collapse the same height and hides More and Remote in the pill', () => {
    const css = readFileSync(resolve(__dirname, '../src/renderer/style.css'), 'utf8')
    expect(css).toMatch(/\.actions button \{[^}]*height: 22px/)
    expect(css).toMatch(/body\.collapsed #more/)
    expect(css).toMatch(/body\.collapsed #remote/)
    expect(css).not.toMatch(/body\.collapsed #collapse/)
    expect(css).not.toMatch(/#(afk|ledger|fade|solid)\b|\.(sun|afk)\b/)
  })

  it('describes the More button as a menu button', () => {
    const page = new DOMParser().parseFromString(readFileSync(resolve(__dirname, '../src/renderer/index.html'), 'utf8'), 'text/html')
    const more = page.getElementById('more')!
    expect(more.getAttribute('aria-haspopup')).toBe('menu')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(more.getAttribute('aria-label')).toBe('More')
  })
})

describe('More button', () => {
  const more = () => document.getElementById('more') as HTMLButtonElement

  it('sends the toggle on each press and does not guess the state itself', () => {
    const { bridge } = setup()
    more().click()
    expect(bridge.toggleMenu).toHaveBeenCalledTimes(1)
    expect(more().getAttribute('aria-expanded')).toBe('false')
    more().click()
    expect(bridge.toggleMenu).toHaveBeenCalledTimes(2)
  })

  it('follows the menu state main pushes', () => {
    const { pushMenu } = setup()
    pushMenu(true)
    expect(more().getAttribute('aria-expanded')).toBe('true')
    pushMenu(false)
    expect(more().getAttribute('aria-expanded')).toBe('false')
  })

  it('looks pressed while expanded, by its stylesheet rule', () => {
    const css = readFileSync(resolve(__dirname, '../src/renderer/style.css'), 'utf8')
    expect(css).toMatch(/\.more\[aria-expanded="true"\]/)
  })
})

describe('break countdown', () => {
  const countdown = () => document.getElementById('countdown') as HTMLElement

  it('shows the time and dims while paused, as the AFK switch holds it', () => {
    const { pushCountdown } = setup()
    pushCountdown({ remainingSeconds: 2530, paused: false })
    expect(countdown().textContent).toBe('42:10')
    expect(countdown().dataset.state).toBeUndefined()
    pushCountdown({ remainingSeconds: 2530, paused: true })
    expect(countdown().dataset.state).toBe('paused')
    expect(countdown().title).toContain('paused')
    pushCountdown({ remainingSeconds: 2529, paused: false })
    expect(countdown().dataset.state).toBeUndefined()
  })

  it('dims through the paused state in the stylesheet', () => {
    const css = readFileSync(resolve(__dirname, '../src/renderer/style.css'), 'utf8')
    expect(css).toMatch(/\.countdown\[data-state="paused"\]/)
  })
})

describe('opacity', () => {
  const alpha = () => document.documentElement.style.getPropertyValue('--bg-alpha')

  it('applies the opacity main pushes to the background', () => {
    const { setOpacity } = setup()
    setOpacity(0.4)
    expect(alpha()).toBe('0.4')
    setOpacity(0.7)
    expect(alpha()).toBe('0.7')
  })

  it('has no opacity buttons of its own any more', () => {
    setup()
    expect(document.getElementById('fade')).toBeNull()
    expect(document.getElementById('solid')).toBeNull()
  })
})

describe('Remote mode toggle', () => {
  const remote = () => document.getElementById('remote') as HTMLButtonElement

  it('is disabled until the backend has answered, and when it is unavailable', () => {
    const { pushRemote } = setup()
    pushRemote({ state: 'unavailable' })
    expect(remote().disabled).toBe(true)
    pushRemote({ state: 'off' })
    expect(remote().disabled).toBe(false)
  })

  it.each([
    [{ state: 'off' }, 'off', 'false'],
    [{ state: 'starting', step: 'docker' }, 'starting', 'mixed'],
    [{ state: 'ready', expiresAt: null }, 'ready', 'true'],
    [{ state: 'failed', reason: 'Docker did not start in time' }, 'failed', 'false'],
  ] as [RemoteStatus, string, string][])('shows %j without a hover', (status, state, checked) => {
    const { pushRemote } = setup()
    pushRemote(status)
    expect(remote().dataset.state).toBe(state)
    expect(remote().getAttribute('aria-checked')).toBe(checked)
  })

  it('asks for Remote mode on from off or failed', () => {
    const { bridge, pushRemote } = setup()
    pushRemote({ state: 'off' })
    remote().click()
    pushRemote({ state: 'failed', reason: 'x' })
    remote().click()
    expect(vi.mocked(bridge.setRemote).mock.calls).toEqual([[true], [true]])
  })

  it('asks for it off from starting (cancel) and from ready', () => {
    const { bridge, pushRemote } = setup()
    pushRemote({ state: 'starting', step: 'gateway' })
    remote().click()
    pushRemote({ state: 'ready', expiresAt: null })
    remote().click()
    expect(vi.mocked(bridge.setRemote).mock.calls).toEqual([[false], [false]])
  })

  it('says what a click does, including why a start failed', () => {
    expect(remoteTitle({ state: 'off' })).toMatch(/turn remote mode on/i)
    expect(remoteTitle({ state: 'starting', step: null })).toMatch(/cancel/i)
    expect(remoteTitle({ state: 'ready', expiresAt: null })).toMatch(/turn it off/i)
    expect(remoteTitle({ state: 'failed', reason: 'Docker Desktop is not installed' })).toContain('Docker Desktop is not installed')
  })

  it('tells the main process when the pointer enters and leaves the Remote button, and only that', () => {
    const { bridge } = setup()
    remote().dispatchEvent(new MouseEvent('mouseenter'))
    remote().dispatchEvent(new MouseEvent('mouseleave'))
    expect(vi.mocked(bridge.remoteHover).mock.calls).toEqual([[true], [false]])
  })
})

describe('due reminder line', () => {
  const lines = () => [...document.querySelectorAll('#reminders .reminder')] as HTMLElement[]
  const buttonNamed = (line: HTMLElement, name: string) =>
    [...line.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement

  it('shows one line with the label, the text, Done and Snooze', () => {
    const { pushReminders } = setup()
    pushReminders([{ id: 4, text: 'Check the changelog', overdue: false }])
    expect(lines()).toHaveLength(1)
    expect(lines()[0].querySelector('.reminder-label')?.textContent).toBe('Due today')
    expect(lines()[0].querySelector('.reminder-text')?.textContent).toBe('Check the changelog')
    expect([...lines()[0].querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Done', 'Snooze'])
  })

  it('labels a reminder from an earlier day Overdue', () => {
    const { pushReminders } = setup()
    pushReminders([{ id: 4, text: 'Old', overdue: true }])
    expect(lines()[0].querySelector('.reminder-label')?.textContent).toBe('Overdue')
  })

  it('clears the line when the list goes empty', () => {
    const { pushReminders } = setup()
    pushReminders([{ id: 4, text: 'x', overdue: false }])
    pushReminders([])
    expect(lines()).toHaveLength(0)
  })

  it('calls Done with the reminder id', () => {
    const { bridge, pushReminders } = setup()
    pushReminders([{ id: 4, text: 'x', overdue: false }])
    buttonNamed(lines()[0], 'Done').click()
    expect(bridge.doneReminder).toHaveBeenCalledWith(4)
  })

  it('offers 1 hour or tomorrow 08:00 after Snooze and sends the choice', () => {
    const { bridge, pushReminders } = setup()
    pushReminders([{ id: 4, text: 'x', overdue: false }])
    buttonNamed(lines()[0], 'Snooze').click()
    expect([...lines()[0].querySelectorAll('button')].map((b) => b.textContent)).toEqual(['1 hour', 'Tomorrow 08:00'])
    buttonNamed(lines()[0], 'Tomorrow 08:00').click()
    expect(bridge.snoozeReminder).toHaveBeenCalledWith(4, 'tomorrow')
  })

  it('shows a note when Done is refused', async () => {
    const { pushReminders } = setup('opened', true, 'stable', false)
    pushReminders([{ id: 4, text: 'x', overdue: false }])
    buttonNamed(lines()[0], 'Done').click()
    await vi.advanceTimersByTimeAsync(0)
    expect(text('#note')).toBe("Couldn't mark the reminder done")
  })
})
