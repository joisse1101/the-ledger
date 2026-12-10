import { contextBridge, ipcRenderer } from 'electron'
import type { UsageBridge } from '../shared/types'

// Channel name repeated from shared/ipc.ts (a sandboxed preload cannot import it);
// tests/ipc.test.ts fails if the two drift.
const bridge: UsageBridge = {
  close: () => ipcRenderer.send('widget:usage-close'),
}

contextBridge.exposeInMainWorld('usage', bridge)
