import * as path from 'node:path'
import { app, ipcMain, Menu, nativeImage, net, Notification, protocol, Tray } from 'electron'
import { chimeFolder, pollLiveAndAfk, switchAfk } from './afk'
import { createApi } from './api'
import { BreakController } from './breakController'
import { BREAK_MINUTES_POLL_MS, BreakTimer, breakCountdown, DEFAULT_BREAK_MINUTES } from './breakTimer'
import { createBreakWindow } from './breakWindow'
import { loadConfig } from './config'
import { MenuController } from './menuController'
import { pushMenuInstance } from './menuInstance'
import { createMenuWindow } from './menuWindow'
import { CHANNELS } from '../shared/ipc'
import { trayTooltip, widgetIdentity } from './identity'
import { startPoller } from './poller'
import { REMINDERS_POLL_MS, ReminderNotifier } from './reminders'
import { loadProjects, PROJECTS_POLL_MS, ProjectsTooltip } from './projectsTooltip'
import { placeBeside, placeTooltip, RemoteTooltip } from './remoteTooltip'
import type { RemoteStatus } from '../shared/types'
import { loadState } from './state'
import { Supervisor } from './supervisor'
import { createDeps } from './system'
import { TooltipSlot } from './tooltipSlot'
import { createTooltipWindow } from './tooltipWindow'
import { createUsageWindow } from './usageWindow'
import { createWidgetWindow, type WidgetWindow } from './window'
import { registerWorkoutHandler, registerWorkoutScheme } from './workoutProtocol'
import { discoverWorkouts, workoutFolders } from './workouts'

const BREAK_TICK_MS = 1000

const config = loadConfig()
// A dev widget gets its own name and userData folder, so its lock below is not stable's.
const identity = widgetIdentity(config.role, app.getPath('appData'))
if (identity) {
  app.setName(identity.name)
  app.setPath('userData', identity.userData)
}

// One widget per user session: a second launch just brings the first one forward.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let widget: WidgetWindow | undefined
  app.on('second-instance', () => widget?.show())
  // The workout scheme must be privileged before the app is ready; its handler is added after.
  registerWorkoutScheme(protocol)

  void app.whenReady().then(() => {
    const api = createApi(config.backendPort)
    const supervisor = new Supervisor(createDeps(config))
    const stateFile = path.join(app.getPath('userData'), 'widget-state.json')

    const win = createWidgetWindow(stateFile, loadState(stateFile))
    widget = win
    // The More menu is its own window under the widget; the controller below decides when it is open.
    const menu = createMenuWindow(() => menuController.onBlur())
    menu.sendOpacity(win.getOpacity())
    // The AFK flag is a local file, read on every poll beside /api/live, so the button works with the backend down.
    const chimes = chimeFolder()
    // The break count pauses while AFK is on; it reads the latest flag the poll below saw.
    let afkOn = false
    const poller = startPoller(
      () => pollLiveAndAfk(() => api.fetchLive(), chimes),
      ({ live, afk }) => {
        afkOn = afk.on
        win.sendState(live)
        win.sendAfk(afk)
        menu.sendAfk(afk)
      },
    )

    // The break timer counts work time; the break window is its own window and the list window is
    // never touched. Closing the break window restarts the count.
    const folders = workoutFolders(config.repoRoot)
    registerWorkoutHandler(protocol, net, folders)
    const breakTimer = new BreakTimer()
    const breaks = new BreakController({
      scan: () => discoverWorkouts(folders),
      openWindow: createBreakWindow,
      onClosed: () => breakTimer.reset(),
    })
    let breakMinutes = DEFAULT_BREAK_MINUTES
    const breakMinutesPoller = startPoller(() => api.fetchBreakMinutes(), (minutes) => (breakMinutes = minutes), BREAK_MINUTES_POLL_MS)
    const pushCountdown = () => win.sendBreakCountdown(breakCountdown(breakTimer, afkOn, breakMinutes, breaks.isOpen))
    const breakTick = setInterval(() => {
      breakTimer.tick(afkOn, breakMinutes)
      if (breakTimer.due) breaks.open()
      pushCountdown()
    }, BREAK_TICK_MS)
    // Seed the value so a page that finishes loading before the first tick is not blank.
    pushCountdown()

    // Remote mode is the backend's to run; the widget only shows it and asks for it on or off.
    let remote: RemoteStatus = { state: 'unavailable' }
    const tooltipWindow = createTooltipWindow()
    // The Remote button and the menu's Open the Ledger item each have a tooltip; they share this one window.
    // The projects list sits beside the menu, not covering it; Remote status stays under the widget.
    const slot = new TooltipSlot((content, source) => {
      if (!content) return tooltipWindow.hide()
      const menuBounds = source === 'projects' ? menu.bounds() : null
      if (menuBounds) tooltipWindow.show(content, menuBounds, placeBeside)
      else tooltipWindow.show(content, win.window.getBounds(), placeTooltip)
    })
    const tooltip = new RemoteTooltip({
      fetchQr: () => api.fetchQr(),
      present: (content) => slot.present('remote', content),
      now: Date.now,
    })
    // Read at startup, every minute, and on each hover, so a hover shows rows at once. The poller
    // never overlaps reads, and a hover during a read joins it.
    const projects = new ProjectsTooltip({
      present: (content) => slot.present('projects', content),
      refresh: () => void projectsPoller.refresh(),
    })
    const projectsPoller = startPoller(() => loadProjects(api), (data) => projects.onData(data), PROJECTS_POLL_MS)
    const applyRemote = (status: RemoteStatus) => {
      remote = status
      win.sendRemote(status)
      tooltip.onStatus(status)
    }
    const remotePoller = startPoller(() => api.fetchRemote(), applyRemote)

    // Due reminders: a line in the widget and one Windows notification each, from this PC's backend.
    // Done and Snooze from either place call the local routes, then re-read so both clear at once.
    const reminderNotifier = new ReminderNotifier(
      (options) => new Notification({ ...options, actions: [...options.actions] }),
      {
        done: (id) => void api.doneReminder(id).then(() => remindersPoller.refresh()),
        snooze: (id, until) => void api.snoozeReminder(id, until).then(() => remindersPoller.refresh()),
        focus: () => win.show(),
      },
    )
    const remindersPoller = startPoller(
      () => api.fetchDueReminders(),
      (reminders) => {
        // A failed read clears the lines (never stale) but leaves the notifications alone.
        win.sendReminders(reminders ?? [])
        if (reminders) reminderNotifier.onDue(reminders)
      },
      REMINDERS_POLL_MS,
    )
    ipcMain.handle(CHANNELS.reminderDone, async (_event, id: unknown) => {
      if (typeof id !== 'number' || !Number.isInteger(id)) return false
      const ok = await api.doneReminder(id)
      void remindersPoller.refresh()
      return ok
    })
    ipcMain.handle(CHANNELS.reminderSnooze, async (_event, id: unknown, until: unknown) => {
      if (typeof id !== 'number' || !Number.isInteger(id) || (until !== 'hour' && until !== 'tomorrow')) return false
      const ok = await api.snoozeReminder(id, until)
      void remindersPoller.refresh()
      return ok
    })

    // Cold start: bring up the backend if nothing answers. A backend that is already running is
    // adopted and, being not ours, is never stopped by Quit.
    void supervisor.ensureBackend()

    ipcMain.handle(CHANNELS.openSession, async (_event, sessionId: unknown) => {
      if (typeof sessionId !== 'string') return 'failed'
      const result = await api.openRepo(sessionId)
      if (result === 'ended') void poller.refresh()
      return result
    })
    ipcMain.on(CHANNELS.setRemote, (_event, enabled: unknown) => {
      if (typeof enabled !== 'boolean') return
      void api.setRemoteMode(enabled).then((status) => {
        applyRemote(status)
        void remotePoller.refresh()
      })
    })
    ipcMain.handle(CHANNELS.setAutoApprove, async (_event, sessionId: unknown, enabled: unknown) => {
      if (typeof sessionId !== 'string' || typeof enabled !== 'boolean') return false
      const ok = await api.setAutoApprove(sessionId, enabled)
      void poller.refresh()
      return ok
    })
    ipcMain.handle(CHANNELS.setAfk, async (_event, enabled: unknown) => {
      if (typeof enabled !== 'boolean') return false
      const ok = await switchAfk(chimes, enabled, () => api.fetchAfkMinutes())
      void poller.refresh()
      return ok
    })
    ipcMain.on(CHANNELS.remoteHover, (_event, hovering: unknown) => {
      if (typeof hovering === 'boolean') tooltip.setHover(hovering)
    })
    ipcMain.on(CHANNELS.ledgerHover, (_event, hovering: unknown) => {
      if (typeof hovering === 'boolean') projects.setHover(hovering)
    })
    ipcMain.handle(CHANNELS.getRole, () => config.role)
    // Open the Ledger lives in the More menu now, so choosing it also closes the menu.
    ipcMain.on(CHANNELS.openLedger, () => menuController.openLedger())
    ipcMain.on(CHANNELS.stepOpacity, (_event, direction: unknown) => {
      if (direction === 1 || direction === -1) menu.sendOpacity(win.stepOpacity(direction))
    })
    ipcMain.on(CHANNELS.setContentHeight, (_event, value: unknown) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return
      win.setContentHeight(value)
      // A resize from the content emits no `resized` event, so the menu is moved here.
      menu.place(win.window.getBounds())
    })
    ipcMain.on(CHANNELS.toggleCollapse, () => {
      win.toggleCollapse()
      menuController.close()
    })
    ipcMain.on(CHANNELS.toggleMenu, () => menuController.toggle())
    ipcMain.on(CHANNELS.menuHeight, (_event, value: unknown) => {
      if (typeof value === 'number') menu.setHeight(value)
    })
    ipcMain.on(CHANNELS.breakStart, () => breaks.start())
    ipcMain.on(CHANNELS.breakSkip, () => breaks.skip())
    ipcMain.on(CHANNELS.breakClose, () => breaks.close())
    ipcMain.on(CHANNELS.breakFinished, () => breaks.finished())

    // The mock usage window makes its BrowserWindow on its first `open()`.
    const usage = createUsageWindow()
    ipcMain.on(CHANNELS.usageClose, (event) => usage.close(event.sender))
    ipcMain.on(CHANNELS.openUsage, () => menuController.openUsage())

    // Main owns whether the menu is open and tells the widget, so More can look pressed. Opening it
    // hides a shown Remote tooltip, and closing it hides the projects tooltip, whose mouseleave
    // never arrives once the menu is hidden.
    const menuController = new MenuController({
      show: () => {
        tooltip.dismiss()
        // The version line shows the cached value at once and the fresh one when the backend answers.
        void pushMenuInstance(config.role, api, (instance) => menu.sendInstance(instance))
        menu.show(win.window.getBounds())
      },
      hide: () => {
        menu.hide()
        projects.setHover(false)
      },
      isFocused: () => menu.isFocused() || win.window.isFocused(),
      onChange: (open) => win.sendMenuState(open),
      openLedger: () => void supervisor.openLedger(),
      openUsage: () => usage.open(),
    })
    // The menu follows the widget when it moves or is resized, and closes when focus leaves both.
    win.window.on('move', () => menu.place(win.window.getBounds()))
    win.window.on('resize', () => menu.place(win.window.getBounds()))
    win.window.on('blur', () => menuController.onBlur())

    const tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'tray.png')))
    tray.setToolTip(trayTooltip(config.role))
    const buildMenu = () =>
      Menu.buildFromTemplate([
        { label: 'Open Ledger', click: () => void supervisor.openLedger() },
        { label: 'Start backend', click: () => void supervisor.ensureBackend().then(() => poller.refresh()) },
        {
          label: win.isVisible() ? 'Hide widget' : 'Show widget',
          click: () => {
            win.toggleVisible()
            menuController.close()
          },
        },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
      ])
    tray.on('click', () => win.show())
    tray.on('right-click', () => tray.popUpContextMenu(buildMenu()))

    // Quitting kills a backend this widget started, and Remote mode would die with it while its
    // gateway container kept running. So close Remote mode first, then stop what we started.
    let quitting = false
    app.on('before-quit', (event) => {
      poller.stop()
      remotePoller.stop()
      projectsPoller.stop()
      breakMinutesPoller.stop()
      remindersPoller.stop()
      clearInterval(breakTick)
      tooltip.dispose()
      projects.dispose()
      tooltipWindow.destroy()
      menuController.dispose()
      menu.destroy()
      usage.destroy()
      const remoteActive = remote.state === 'starting' || remote.state === 'ready'
      if (!quitting && remoteActive && supervisor.ownedNames().includes('backend')) {
        quitting = true
        event.preventDefault()
        void api.setRemoteMode(false).finally(() => {
          supervisor.stopOwned()
          app.quit()
        })
        return
      }
      supervisor.stopOwned()
    })
  })

  // The window has no close button; if it is ever closed, quit rather than leave an invisible process.
  app.on('window-all-closed', () => app.quit())
}
