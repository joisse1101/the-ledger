import type { UsageBridge } from '../shared/types'
import { mountUsage } from './usageApp.js'

declare global {
  interface Window {
    usage: UsageBridge
  }
}

mountUsage(document, window.usage, Date.now(), Math.random)
