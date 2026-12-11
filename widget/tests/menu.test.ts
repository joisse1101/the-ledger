// @vitest-environment jsdom
import * as fs from 'node:fs'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountMenu } from '../src/renderer/menuApp'
import { afkTitle } from '../src/renderer/view'
import type { AfkState, InstanceInfo, MenuBridge } from '../src/shared/types'

const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'menu.html'), 'utf8')

const installed = (on: boolean, minutesLeft = 0): AfkState => ({ installed: true, on, minutesLeft })

let pushAfk!: (afk: AfkState) => void
let pushOpacity!: (opacity: number) => void
let pushInstance!: (instance: InstanceInfo) => void
let bridge: MenuBridge

function setup(afkResult = true) {
  document.body.innerHTML = new DOMParser().parseFromString(page, 'text/html').body.innerHTML
  bridge = {
    onAfk: (cb) => (pushAfk = cb),
    onOpacity: (cb) => (pushOpacity = cb),
    onInstance: (cb) => (pushInstance = cb),
    setAfk: vi.fn(async () => afkResult),
    stepOpacity: vi.fn(),
    openLedger: vi.fn(),
    ledgerHover: vi.fn(),
    openUsage: vi.fn(),
    setHeight: vi.fn(),
  }
  mountMenu(document, bridge)
}

const byId = (id: string) => document.getElementById(id) as HTMLButtonElement
const afk = () => byId('afk')
const status = () => document.getElementById('status')!.textContent

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('items', () => {
  it('holds AFK, Opacity, Open the Ledger and the joke item, in that order', () => {
    setup()
    const items = [...document.querySelectorAll('.menu > .item')].map((n) => n.textContent?.trim())
    expect(items).toEqual(['AFK', 'Opacity−100%+', 'Open the Ledger', "…I'm WORKING 😰"])
    expect(document.querySelector('.menu')?.getAttribute('role')).toBe('menu')
  })

  it('has no inline style that the page CSP would block', () => {
    setup()
    expect(document.querySelector('[style]')).toBeNull()
    expect(page).toContain("style-src 'self'")
  })
})

describe('AFK item', () => {
  it('is a checkbox menu item, hidden until the chime hook is known to be installed', () => {
    setup()
    expect(afk().getAttribute('role')).toBe('menuitemcheckbox')
    expect(afk().hidden).toBe(true)
    pushAfk({ installed: false, on: false, minutesLeft: 0 })
    expect(afk().hidden).toBe(true)
    pushAfk(installed(false))
    expect(afk().hidden).toBe(false)
  })

  it('shows on through aria-checked, with the time left in the hover text', () => {
    setup()
    pushAfk(installed(true, 20))
    expect(afk().getAttribute('aria-checked')).toBe('true')
    expect(afk().title).toBe(afkTitle(installed(true, 20)))
    expect(afk().title).toContain('20 minutes')
  })

  it('shows off through aria-checked, with what a click does in the hover text', () => {
    setup()
    pushAfk(installed(false))
    expect(afk().getAttribute('aria-checked')).toBe('false')
    expect(afk().title).toMatch(/^Turn on AFK/)
  })

  it('keeps the dot and the fixed label AFK whether on or off', () => {
    setup()
    for (const state of [installed(true, 5), installed(false)]) {
      pushAfk(state)
      expect(afk().querySelector('.dot')).not.toBeNull()
      expect(afk().textContent).toBe('AFK')
    }
  })

  it('switches to off when the next poll says the flag has expired', () => {
    setup()
    pushAfk(installed(true, 1))
    expect(afk().getAttribute('aria-checked')).toBe('true')
    pushAfk(installed(false))
    expect(afk().getAttribute('aria-checked')).toBe('false')
  })

  it('words the time left in the singular for one minute', () => {
    expect(afkTitle(installed(true, 1))).toContain('1 minute more')
  })

  it('asks the bridge to switch on from off, and off from on', () => {
    setup()
    pushAfk(installed(false))
    afk().click()
    pushAfk(installed(true, 30))
    afk().click()
    expect(vi.mocked(bridge.setAfk).mock.calls).toEqual([[true], [false]])
  })

  it('shows no status while the change works', async () => {
    setup(true)
    pushAfk(installed(false))
    afk().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(status()).toBe('')
  })

  it("shows \"Couldn't change AFK\" for three seconds when the flag could not be changed", async () => {
    setup(false)
    pushAfk(installed(false))
    afk().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(status()).toBe("Couldn't change AFK")
    await vi.advanceTimersByTimeAsync(2900)
    expect(status()).toBe("Couldn't change AFK")
    await vi.advanceTimersByTimeAsync(200)
    expect(status()).toBe('')
  })

  it('is covered by the status row only while it shows: the row is hidden when empty', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'menu.css'), 'utf8')
    expect(css).toMatch(/\.status:empty\s*{\s*display:\s*none/)
    expect(css).toMatch(/\.item\[hidden\]\s*{\s*display:\s*none/)
  })
})

describe('window height', () => {
  it('reports a height when it loads, when AFK appears or goes, and when the status shows and clears', async () => {
    setup(false)
    expect(bridge.setHeight).toHaveBeenCalledTimes(1)
    pushAfk(installed(false))
    expect(bridge.setHeight).toHaveBeenCalledTimes(2)
    afk().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(bridge.setHeight).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(3000)
    expect(bridge.setHeight).toHaveBeenCalledTimes(4)
  })

  it('reports the height of the menu box, rounded up', () => {
    setup()
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120.4)
    pushAfk(installed(true, 3))
    expect(vi.mocked(bridge.setHeight).mock.lastCall![0]).toBe(121)
    vi.restoreAllMocks()
  })
})

describe('opacity', () => {
  it('draws the percentage main pushes, whole', () => {
    setup()
    pushOpacity(0.7)
    expect(document.getElementById('opacity-pct')?.textContent).toBe('70%')
    pushOpacity(1)
    expect(document.getElementById('opacity-pct')?.textContent).toBe('100%')
    pushOpacity(0.30000000004)
    expect(document.getElementById('opacity-pct')?.textContent).toBe('30%')
  })

  it('asks main to step down from − and up from +, without changing the value itself', () => {
    setup()
    pushOpacity(0.5)
    byId('more-transparent').click()
    byId('less-transparent').click()
    byId('less-transparent').click()
    expect(vi.mocked(bridge.stepOpacity).mock.calls).toEqual([[-1], [1], [1]])
    expect(document.getElementById('opacity-pct')?.textContent).toBe('50%')
  })

  it('labels the buttons for what they do', () => {
    setup()
    expect(byId('more-transparent').getAttribute('aria-label')).toBe('More transparent')
    expect(byId('less-transparent').getAttribute('aria-label')).toBe('Less transparent')
  })
})

describe('Open the Ledger', () => {
  it('opens the dashboard on a click', () => {
    setup()
    byId('ledger').click()
    expect(bridge.openLedger).toHaveBeenCalledTimes(1)
    expect(bridge.openUsage).not.toHaveBeenCalled()
  })

  it('tells the main process when the pointer enters and leaves it', () => {
    setup()
    byId('ledger').dispatchEvent(new MouseEvent('mouseenter'))
    byId('ledger').dispatchEvent(new MouseEvent('mouseleave'))
    expect(vi.mocked(bridge.ledgerHover).mock.calls).toEqual([[true], [false]])
  })

  it('shows no hover for the other items', () => {
    setup()
    byId('working').dispatchEvent(new MouseEvent('mouseenter'))
    afk().dispatchEvent(new MouseEvent('mouseenter'))
    expect(bridge.ledgerHover).not.toHaveBeenCalled()
  })
})

describe("…I'm WORKING", () => {
  it('opens the usage window on a click', () => {
    setup()
    byId('working').click()
    expect(bridge.openUsage).toHaveBeenCalledTimes(1)
    expect(bridge.openLedger).not.toHaveBeenCalled()
  })
})

describe('version line', () => {
  const line = () => document.getElementById('instance')!
  const kind = () => document.getElementById('instance-kind')!.textContent
  const version = () => document.getElementById('instance-version')!.textContent
  const installedCopy: InstanceInfo = { role: 'stable', version: '1.0.0', commit: '4491750abcdef123' }

  it('comes after the status row, behind a separator rule, as a presentation-role line', () => {
    setup()
    const children = [...document.querySelector('.menu')!.children]
    const statusAt = children.indexOf(document.getElementById('status')!)
    expect(children[statusAt + 1].getAttribute('role')).toBe('separator')
    expect(children[statusAt + 2]).toBe(line())
    expect(children[statusAt + 2]).toBe(children[children.length - 1])
    expect(line().getAttribute('role')).toBe('none')
  })

  it('reads Installed and v1.0.0 for an installed copy, with the version and short commit in the tooltip', () => {
    setup()
    pushInstance(installedCopy)
    expect(kind()).toBe('Installed')
    expect(version()).toBe('v1.0.0')
    expect(line().title).toBe('Installed copy, v1.0.0, commit 4491750')
    expect(line().dataset.state).toBe('installed')
  })

  it('adds no v to a version that does not start with a digit', () => {
    setup()
    pushInstance({ role: 'stable', version: 'pr-98-425056d', commit: null })
    expect(version()).toBe('pr-98-425056d')
    expect(line().title).toBe('Installed copy, pr-98-425056d')
  })

  it('reads Checkout and "not versioned" for a checkout, with its own tooltip', () => {
    setup()
    pushInstance({ role: 'dev', version: null, commit: null })
    expect(kind()).toBe('Checkout')
    expect(version()).toBe('not versioned')
    expect(line().title).toBe('Source checkout, not the installed release')
    expect(line().dataset.state).toBe('checkout')
  })

  it('reads Installed and "unknown" when the release file could not be read, with its own tooltip', () => {
    setup()
    pushInstance({ role: 'stable', version: null, commit: null })
    expect(kind()).toBe('Installed')
    expect(version()).toBe('unknown')
    expect(line().title).toBe('Installed copy, its release file could not be read')
    expect(line().dataset.state).toBe('unreadable')
  })

  it('says the version is not read yet when the backend has not answered', () => {
    setup()
    pushInstance({ role: 'stable', version: null, commit: null, answered: false })
    expect(version()).toBe('unknown')
    expect(line().title).toBe('Installed copy, version not read yet')
  })

  it('marks the dot as a decoration and shows the version in the monospace font', () => {
    setup()
    const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'menu.css'), 'utf8')
    expect(document.querySelector('.instance-dot')?.getAttribute('aria-hidden')).toBe('true')
    expect(css).toMatch(/\.instance-version\s*{[^}]*font-family:[^;}]*monospace/)
    expect(css).toMatch(/\.instance-version\s*{[^}]*text-overflow:\s*ellipsis/)
  })

  it('cannot be focused and does nothing on a click', () => {
    setup()
    pushInstance(installedCopy)
    for (const node of [line(), ...line().querySelectorAll('*'), document.querySelector('[role="separator"]')!]) {
      expect(node.hasAttribute('tabindex')).toBe(false)
      expect(node.matches('button, a, input, [role="menuitem"]')).toBe(false)
    }
    line().click()
    line().dispatchEvent(new MouseEvent('mouseenter'))
    expect(bridge.openLedger).not.toHaveBeenCalled()
    expect(bridge.openUsage).not.toHaveBeenCalled()
    expect(bridge.ledgerHover).not.toHaveBeenCalled()
    expect(bridge.stepOpacity).not.toHaveBeenCalled()
    expect(bridge.setAfk).not.toHaveBeenCalled()
  })

  it('reports the height again after the line is set', () => {
    setup()
    expect(bridge.setHeight).toHaveBeenCalledTimes(1)
    pushInstance(installedCopy)
    expect(bridge.setHeight).toHaveBeenCalledTimes(2)
    pushInstance({ role: 'dev', version: null, commit: null })
    expect(bridge.setHeight).toHaveBeenCalledTimes(3)
  })
})
