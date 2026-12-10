import * as path from 'node:path'
import { BrowserWindow, nativeTheme, screen, type WebContents } from 'electron'
import { keepTitleBarReachable } from './usageBounds'

const USAGE_SIZE = { width: 860, height: 680 }
/** The page's title bar: 12 px padding, a 28 px close button, 12 px padding and a 1 px border. */
const TITLE_BAR_HEIGHT = 12 + 28 + 12 + 1

export interface UsageWindow {
  /** Opens the window, or restores and focuses the one that is already open. */
  open(): void
  /** Closes the window when `sender` is its page, so no other window can close it. */
  close(sender: WebContents): void
  destroy(): void
}

/**
 * The mock usage window. Unlike the break window it is an ordinary window: not always on top, with a
 * taskbar entry, shown with `show()` and `focus()` because the user opened it on purpose. Frameless
 * and not resizable; the page's title bar drags it, and after each move `keepTitleBarReachable`
 * pulls it back if the bar would be out of reach. Only one exists: a second `open` brings it
 * forward. The BrowserWindow is made on the first `open` and destroyed when it closes.
 */
export function createUsageWindow(): UsageWindow {
  let window: BrowserWindow | undefined

  const create = (): BrowserWindow => {
    const created = new BrowserWindow({
      ...USAGE_SIZE,
      frame: false,
      resizable: false,
      fullscreenable: false,
      maximizable: false,
      show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#121214' : '#f3eef0',
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'usage.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    })
    created.setMenuBarVisibility(false)
    created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    created.webContents.on('will-navigate', (event) => event.preventDefault())
    created.on('moved', () => {
      const bounds = created.getBounds()
      const workAreas = screen.getAllDisplays().map((display) => display.workArea)
      const next = keepTitleBarReachable(bounds, workAreas, TITLE_BAR_HEIGHT)
      // setPosition, not setBounds: setBounds can grow the window a pixel at a time on fractional scaling.
      if (next.x !== bounds.x || next.y !== bounds.y) created.setPosition(next.x, next.y)
    })
    created.on('closed', () => {
      if (window === created) window = undefined
    })
    created.once('ready-to-show', () => {
      created.show()
      created.focus()
    })
    void created.loadFile(path.join(__dirname, '..', 'ui', 'renderer', 'usage.html'))
    return created
  }

  const destroy = (): void => {
    if (window && !window.isDestroyed()) window.destroy()
    window = undefined
  }

  return {
    open() {
      if (!window || window.isDestroyed()) {
        window = create()
        return
      }
      // Until ready-to-show the page is blank; that event shows it.
      if (!window.isVisible() && !window.isMinimized()) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    },
    close(sender) {
      if (window && !window.isDestroyed() && window.webContents === sender) destroy()
    },
    destroy,
  }
}
