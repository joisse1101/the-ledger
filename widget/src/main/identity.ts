import * as path from 'node:path'
import type { Role } from '../shared/types'

export const DEV_APP_NAME = 'Ledger Widget (dev)'

export interface Identity {
  name: string
  userData: string
}

/** A dev widget takes its own name and userData folder so its single-instance lock is separate
 *  from the stable widget's. Stable keeps Electron's defaults, so it returns null. */
export function widgetIdentity(role: Role, appData: string): Identity | null {
  if (role === 'stable') return null
  return { name: DEV_APP_NAME, userData: path.join(appData, DEV_APP_NAME) }
}

/** The tray tooltip; the dev copy says so. */
export function trayTooltip(role: Role): string {
  return role === 'dev' ? 'Ledger live sessions (dev)' : 'Ledger live sessions'
}
