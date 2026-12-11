import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MenuController } from '../src/main/menuController'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup() {
  const focus = { value: false }
  const calls: string[] = []
  const deps = {
    show: vi.fn(() => calls.push('show')),
    hide: vi.fn(() => calls.push('hide')),
    isFocused: vi.fn(() => focus.value),
    onChange: vi.fn((open: boolean) => calls.push(`state:${open}`)),
    openLedger: vi.fn(() => calls.push('ledger')),
    openUsage: vi.fn(() => calls.push('usage')),
  }
  const menu = new MenuController(deps)
  return { menu, deps, focus, calls }
}

describe('toggle', () => {
  it('opens, then closes on the second press', () => {
    const { menu, deps, calls } = setup()
    menu.toggle()
    expect(menu.isOpen).toBe(true)
    menu.toggle()
    expect(menu.isOpen).toBe(false)
    expect(calls).toEqual(['show', 'state:true', 'hide', 'state:false'])
    expect(deps.show).toHaveBeenCalledTimes(1)
  })

  it('opens again after it was closed', () => {
    const { menu, deps } = setup()
    menu.toggle()
    menu.toggle()
    menu.toggle()
    expect(menu.isOpen).toBe(true)
    expect(deps.show).toHaveBeenCalledTimes(2)
  })

  it('does not show twice for a repeated open', () => {
    const { menu, deps } = setup()
    menu.open()
    menu.open()
    expect(deps.show).toHaveBeenCalledTimes(1)
    expect(deps.onChange).toHaveBeenCalledTimes(1)
  })
})

describe('close', () => {
  it('closes an open menu, as collapse and hiding from the tray do', () => {
    const { menu, deps } = setup()
    menu.open()
    menu.close()
    expect(menu.isOpen).toBe(false)
    expect(deps.hide).toHaveBeenCalledTimes(1)
    expect(deps.onChange).toHaveBeenLastCalledWith(false)
  })

  it('does nothing when it is already closed', () => {
    const { menu, deps } = setup()
    menu.close()
    expect(deps.hide).not.toHaveBeenCalled()
    expect(deps.onChange).not.toHaveBeenCalled()
  })
})

describe('choosing an item', () => {
  it('closes the menu and opens the usage window', () => {
    const { menu, deps, calls } = setup()
    menu.open()
    calls.length = 0
    menu.openUsage()
    expect(menu.isOpen).toBe(false)
    expect(deps.openUsage).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['hide', 'state:false', 'usage'])
  })

  it('closes the menu and opens the dashboard', () => {
    const { menu, deps, calls } = setup()
    menu.open()
    calls.length = 0
    menu.openLedger()
    expect(menu.isOpen).toBe(false)
    expect(deps.openLedger).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['hide', 'state:false', 'ledger'])
  })

  it('still opens the dashboard when the menu was not open', () => {
    const { menu, deps } = setup()
    menu.openLedger()
    expect(deps.openLedger).toHaveBeenCalledTimes(1)
    expect(deps.hide).not.toHaveBeenCalled()
  })
})

describe('focus', () => {
  it('closes one tick after a blur when neither window is focused', () => {
    const { menu, focus } = setup()
    menu.open()
    focus.value = false
    menu.onBlur()
    expect(menu.isOpen).toBe(true)
    vi.advanceTimersByTime(0)
    expect(menu.isOpen).toBe(false)
  })

  it('stays open when the widget has focus one tick after a blur', () => {
    const { menu, focus } = setup()
    menu.open()
    menu.onBlur()
    focus.value = true
    vi.advanceTimersByTime(0)
    expect(menu.isOpen).toBe(true)
  })

  it('stays open when focus moved to the menu', () => {
    const { menu, focus, deps } = setup()
    menu.open()
    menu.onBlur()
    focus.value = true
    vi.advanceTimersByTime(10)
    expect(menu.isOpen).toBe(true)
    expect(deps.hide).not.toHaveBeenCalled()
  })

  it('ignores a blur while closed', () => {
    const { menu, deps } = setup()
    menu.onBlur()
    vi.advanceTimersByTime(10)
    expect(deps.isFocused).not.toHaveBeenCalled()
    expect(deps.hide).not.toHaveBeenCalled()
  })

  it('does not close a menu that was closed and reopened before the tick', () => {
    const { menu, focus } = setup()
    menu.open()
    menu.onBlur()
    menu.close()
    focus.value = true
    menu.open()
    vi.advanceTimersByTime(10)
    expect(menu.isOpen).toBe(true)
  })

  it('stops a pending check on dispose', () => {
    const { menu, deps } = setup()
    menu.open()
    menu.onBlur()
    menu.dispose()
    vi.advanceTimersByTime(10)
    expect(deps.hide).not.toHaveBeenCalled()
  })
})
