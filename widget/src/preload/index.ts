import { contextBridge, ipcRenderer } from 'electron'
import type { BreakCountdown, DueReminder, LiveState, OpenRepoResult, RemoteStatus, Role, WidgetBridge } from '../shared/types'

// A sandboxed preload cannot require local files, so the channel names are repeated here from
// shared/ipc.ts; tests/ipc.test.ts fails if they drift.
const bridge: WidgetBridge = {
  getRole: (): Promise<Role> => ipcRenderer.invoke('widget:get-role'),
  onState: (callback) => {
    ipcRenderer.on('widget:state', (_event, state: LiveState) => callback(state))
  },
  onCollapsed: (callback) => {
    ipcRenderer.on('widget:collapsed', (_event, collapsed: boolean) => callback(collapsed))
  },
  onOpacity: (callback) => {
    ipcRenderer.on('widget:opacity', (_event, opacity: number) => callback(opacity))
  },
  onRemote: (callback) => {
    ipcRenderer.on('widget:remote-state', (_event, status: RemoteStatus) => callback(status))
  },
  onMenuState: (callback) => {
    ipcRenderer.on('widget:menu-state', (_event, open: boolean) => callback(open))
  },
  onBreakCountdown: (callback) => {
    ipcRenderer.on('widget:break-countdown', (_event, countdown: BreakCountdown) => callback(countdown))
  },
  setRemote: (enabled) => ipcRenderer.send('widget:set-remote', enabled),
  setAutoApprove: (sessionId, enabled): Promise<boolean> =>
    ipcRenderer.invoke('widget:set-auto-approve', sessionId, enabled),
  remoteHover: (hovering) => ipcRenderer.send('widget:remote-hover', hovering),
  setContentHeight: (height) => ipcRenderer.send('widget:set-content-height', height),
  openSession: (sessionId): Promise<OpenRepoResult> => ipcRenderer.invoke('widget:open-session', sessionId),
  toggleMenu: () => ipcRenderer.send('widget:toggle-menu'),
  toggleCollapse: () => ipcRenderer.send('widget:toggle-collapse'),
  onReminders: (callback) => {
    ipcRenderer.on('widget:reminders', (_event, reminders: DueReminder[]) => callback(reminders))
  },
  doneReminder: (id): Promise<boolean> => ipcRenderer.invoke('widget:reminder-done', id),
  snoozeReminder: (id, until): Promise<boolean> => ipcRenderer.invoke('widget:reminder-snooze', id, until),
}

contextBridge.exposeInMainWorld('widget', bridge)
