import * as path from 'node:path'
import { BrowserWindow, nativeTheme, screen } from 'electron'
import { CHANNELS } from '../shared/ipc'
import type { TooltipContent } from '../shared/types'
import type { Rect } from './state'
import { MESSAGE_SIZE, tooltipSize } from './tooltipSize'

/** Where a tooltip of `size` goes relative to `anchor`, inside `workArea`: `placeTooltip` or `placeBeside`. */
export type Placement = (
  anchor: Rect,
  size: { width: number; height: number },
  workArea: Rect,
) => { x: number; y: number }

export interface TooltipWindow {
  /** Draws `content` where `place` puts it relative to `anchor` (a window's bounds) without taking focus. */
  show(content: TooltipContent, anchor: Rect, place: Placement): void
  hide(): void
  destroy(): void
}

/**
 * The small window beside the widget that shows Remote mode's status and sign-in code, or the
 * projects list. Frameless, always on top, never focusable, ignoring the mouse (so it can't be
 * stuck open or steal a click), and no taskbar entry. It draws only what the main process sends it,
 * sized by `tooltipSize`, in the same sandbox and CSP as the widget. Created on first use and kept
 * hidden between uses.
 */
export function createTooltipWindow(): TooltipWindow {
  let window: BrowserWindow | undefined
  let loaded = false
  let pending: TooltipContent | undefined

  const ensure = (): BrowserWindow => {
    if (window && !window.isDestroyed()) return window
    loaded = false
    const created = new BrowserWindow({
      ...MESSAGE_SIZE,
      frame: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      fullscreenable: false,
      maximizable: false,
      show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#121214' : '#f3eef0',
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'tooltip.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    })
    created.setAlwaysOnTop(true, 'screen-saver')
    created.setIgnoreMouseEvents(true)
    created.setMenuBarVisibility(false)
    created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    created.webContents.on('will-navigate', (event) => event.preventDefault())
    created.webContents.on('did-finish-load', () => {
      loaded = true
      if (pending) created.webContents.send(CHANNELS.tooltip, pending)
    })
    void created.loadFile(path.join(__dirname, '..', 'ui', 'renderer', 'tooltip.html'))
    window = created
    return created
  }

  return {
    show(content, anchor, place) {
      const target = ensure()
      const size = tooltipSize(content)
      const workArea = screen.getDisplayMatching(anchor).workArea
      target.setBounds({ ...place(anchor, size, workArea), ...size })
      pending = content
      if (loaded) target.webContents.send(CHANNELS.tooltip, content)
      if (!target.isVisible()) target.showInactive()
    },
    hide() {
      pending = undefined
      if (window && !window.isDestroyed() && window.isVisible()) window.hide()
    },
    destroy() {
      pending = undefined
      if (window && !window.isDestroyed()) window.destroy()
      window = undefined
    },
  }
}
