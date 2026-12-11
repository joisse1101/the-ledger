import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pushMenuInstance, toMenuInstance, type InstanceSource } from '../src/main/menuInstance'
import { CHANNELS } from '../src/shared/ipc'
import type { InstanceInfo } from '../src/shared/types'

// A stand-in for the electron module: one fake window whose page "loads" when the test says so.
const fake = vi.hoisted(() => {
  const state = { loadListener: undefined as undefined | (() => void), sent: [] as Array<[string, unknown]> }
  return state
})

vi.mock('electron', () => {
  class BrowserWindow {
    webContents = {
      setWindowOpenHandler: vi.fn(),
      on: (event: string, listener: () => void) => {
        if (event === 'did-finish-load') fake.loadListener = listener
      },
      send: (channel: string, payload: unknown) => fake.sent.push([channel, payload]),
    }
    setAlwaysOnTop = vi.fn()
    setMenuBarVisibility = vi.fn()
    on = vi.fn()
    loadFile = vi.fn(async () => undefined)
    isDestroyed = () => false
    isVisible = () => false
    showInactive = vi.fn()
    setBounds = vi.fn()
  }
  return {
    BrowserWindow,
    nativeTheme: { shouldUseDarkColors: false },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  }
})

const { createMenuWindow } = await import('../src/main/menuWindow')

const anchor = { x: 100, y: 100, width: 300, height: 200 }
const installed: InstanceInfo = { role: 'stable', version: '1.0.0', commit: '4491750abcdef' }

beforeEach(() => {
  fake.loadListener = undefined
  fake.sent = []
})

describe('the menu window version line', () => {
  it('holds a push made before the page loads and replays it on the first load', () => {
    const menu = createMenuWindow(() => undefined)
    menu.show(anchor)
    menu.sendInstance(installed)
    expect(fake.sent).toEqual([])

    fake.loadListener!()

    expect(fake.sent).toEqual([[CHANNELS.menuInstance, installed]])
  })

  it('sends a push straight away once the page has loaded, and replays only the latest', () => {
    const menu = createMenuWindow(() => undefined)
    menu.show(anchor)
    fake.loadListener!()
    menu.sendInstance(installed)
    expect(fake.sent).toEqual([[CHANNELS.menuInstance, installed]])

    const newer = { ...installed, version: '1.1.0' }
    menu.sendInstance(newer)
    fake.sent = []
    fake.loadListener!()
    expect(fake.sent).toEqual([[CHANNELS.menuInstance, newer]])
  })
})

describe('pushMenuInstance', () => {
  const source = (last: InstanceInfo | null, fetched: InstanceInfo | null): InstanceSource => ({
    lastInstance: () => last,
    fetchInstance: async () => fetched,
  })

  it('pushes the cached value at once and the fresh one after the fetch', async () => {
    const sent: InstanceInfo[] = []
    const fresh = { ...installed, version: '1.1.0' }
    await pushMenuInstance('stable', source(installed, fresh), (i) => sent.push(i))
    expect(sent).toEqual([{ ...installed, answered: true }, { ...fresh, answered: true }])
  })

  it('pushes the role with no version before anything was read, and nothing more when the fetch fails', async () => {
    const sent: InstanceInfo[] = []
    await pushMenuInstance('stable', source(null, null), (i) => sent.push(i))
    expect(sent).toEqual([{ role: 'stable', version: null, commit: null, answered: false }])
  })

  it('shows a checkout as a checkout with the backend down', async () => {
    const sent: InstanceInfo[] = []
    await pushMenuInstance('dev', source(null, null), (i) => sent.push(i))
    expect(sent).toEqual([{ role: 'dev', version: null, commit: null, answered: false }])
  })

  it('lets the widget role win over a backend that reports the other one', () => {
    expect(toMenuInstance('dev', installed)).toEqual({ role: 'dev', version: '1.0.0', commit: '4491750abcdef', answered: true })
  })

  it('keeps the cached value when the fetch fails', async () => {
    const sent: InstanceInfo[] = []
    await pushMenuInstance('stable', source(installed, null), (i) => sent.push(i))
    expect(sent).toEqual([{ ...installed, answered: true }])
  })
})
