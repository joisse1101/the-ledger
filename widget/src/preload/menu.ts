import { contextBridge, ipcRenderer } from 'electron'
import type { AfkState, InstanceInfo, MenuBridge } from '../shared/types'

// Channel names repeated from shared/ipc.ts (a sandboxed preload cannot import it);
// tests/ipc.test.ts fails if the two drift.
const bridge: MenuBridge = {
  onAfk: (callback) => {
    ipcRenderer.on('widget:afk-state', (_event, afk: AfkState) => callback(afk))
  },
  onOpacity: (callback) => {
    ipcRenderer.on('widget:opacity', (_event, opacity: number) => callback(opacity))
  },
  onInstance: (callback) => {
    ipcRenderer.on('widget:menu-instance', (_event, instance: InstanceInfo) => callback(instance))
  },
  setAfk: (enabled): Promise<boolean> => ipcRenderer.invoke('widget:set-afk', enabled),
  stepOpacity: (direction) => ipcRenderer.send('widget:step-opacity', direction),
  openLedger: () => ipcRenderer.send('widget:open-ledger'),
  ledgerHover: (hovering) => ipcRenderer.send('widget:ledger-hover', hovering),
  openUsage: () => ipcRenderer.send('widget:open-usage'),
  setHeight: (height) => ipcRenderer.send('widget:menu-height', height),
}

contextBridge.exposeInMainWorld('menu', bridge)
