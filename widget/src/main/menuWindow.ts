import * as path from 'node:path'
import { BrowserWindow, nativeTheme, screen } from 'electron'
import { CHANNELS } from '../shared/ipc'
import type { AfkState, InstanceInfo } from '../shared/types'
import { placeTooltip } from './remoteTooltip'
import type { Rect } from './state'

export const MENU_WIDTH = 240
/** Until the page reports its real height, sized for the most it can hold: four 28 px items (AFK,
 *  Opacity, Open the Ledger, the joke item), the version line (a 1 px rule with 4 px above it, then
 *  24 px of text), and the padding and border around them. Without the AFK item the page reports
 *  28 px less. */
const INITIAL_HEIGHT = 4 * 28 + 29 + 10

export interface MenuWindow {
  /** Shows the menu under `anchor` (the widget's bounds) without taking focus. */
  show(anchor: Rect): void
  /** Moves a shown menu to follow `anchor`; does nothing while the menu is hidden. */
  place(anchor: Rect): void
  hide(): void
  /** The menu's bounds while it is shown, so a tooltip can sit beside it; null while hidden. */
  bounds(): Rect | null
  isFocused(): boolean
  /** Sizes the window to the height its page reports, and keeps it under the same anchor. */
  setHeight(height: number): void
  sendAfk(afk: AfkState): void
  sendOpacity(opacity: number): void
  sendInstance(instance: InstanceInfo): void
  destroy(): void
}

/**
 * The More menu window. Frameless, opaque and always on top at the `'screen-saver'` level, with no
 * taskbar entry. Like the break window it is focusable (its buttons take clicks) but shown with
 * `showInactive`. It is created on first use and kept hidden between uses, in the same sandbox and
 * with the same navigation guards as the other windows. It is placed under the widget by
 * `placeTooltip`. It keeps the latest AFK, opacity and version-line pushes and sends them when its page has
 * loaded. `onBlur` runs when the window loses focus.
 */
export function createMenuWindow(onBlur: () => void): MenuWindow {
  let window: BrowserWindow | undefined
  let loaded = false
  let wanted = false
  let anchor: Rect | null = null
  let height = INITIAL_HEIGHT
  let lastAfk: AfkState | null = null
  let lastOpacity: number | null = null
  let lastInstance: InstanceInfo | null = null

  const reposition = (target: BrowserWindow): void => {
    if (!anchor) return
    const size = { width: MENU_WIDTH, height }
    const workArea = screen.getDisplayMatching(anchor).workArea
    target.setBounds({ ...placeTooltip(anchor, size, workArea), ...size })
  }

  const reveal = (target: BrowserWindow): void => {
    reposition(target)
    if (!target.isVisible()) target.showInactive()
  }

  const ensure = (): BrowserWindow => {
    if (window && !window.isDestroyed()) return window
    loaded = false
    const created = new BrowserWindow({
      width: MENU_WIDTH,
      height,
      frame: false,
      resizable: false,
      movable: false,
      fullscreenable: false,
      maximizable: false,
      minimizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#121214' : '#f3eef0',
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'menu.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    })
    created.setAlwaysOnTop(true, 'screen-saver')
    created.setMenuBarVisibility(false)
    created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    created.webContents.on('will-navigate', (event) => event.preventDefault())
    created.webContents.on('did-finish-load', () => {
      loaded = true
      if (lastOpacity !== null) created.webContents.send(CHANNELS.opacity, lastOpacity)
      if (lastAfk) created.webContents.send(CHANNELS.afkState, lastAfk)
      if (lastInstance) created.webContents.send(CHANNELS.menuInstance, lastInstance)
      // The window is shown only now, so the first paint already has its items and its height.
      if (wanted) reveal(created)
    })
    created.on('blur', onBlur)
    created.on('closed', () => {
      if (window === created) window = undefined
    })
    void created.loadFile(path.join(__dirname, '..', 'ui', 'renderer', 'menu.html'))
    window = created
    return created
  }

  const live = (): BrowserWindow | undefined => (window && !window.isDestroyed() ? window : undefined)

  return {
    show(next) {
      anchor = next
      wanted = true
      const target = ensure()
      if (loaded) reveal(target)
    },
    place(next) {
      anchor = next
      const target = live()
      if (target && target.isVisible()) reposition(target)
    },
    hide() {
      wanted = false
      const target = live()
      if (target && target.isVisible()) target.hide()
    },
    bounds() {
      const target = live()
      return target && target.isVisible() ? target.getBounds() : null
    },
    isFocused: () => live()?.isFocused() ?? false,
    setHeight(next) {
      if (!Number.isFinite(next) || next < 1) return
      height = Math.ceil(next)
      const target = live()
      if (target && target.isVisible()) reposition(target)
    },
    sendAfk(afk) {
      lastAfk = afk
      const target = live()
      if (target && loaded) target.webContents.send(CHANNELS.afkState, afk)
    },
    sendOpacity(opacity) {
      lastOpacity = opacity
      const target = live()
      if (target && loaded) target.webContents.send(CHANNELS.opacity, opacity)
    },
    sendInstance(instance) {
      lastInstance = instance
      const target = live()
      if (target && loaded) target.webContents.send(CHANNELS.menuInstance, instance)
    },
    destroy() {
      wanted = false
      const target = live()
      if (target) target.destroy()
      window = undefined
    },
  }
}
