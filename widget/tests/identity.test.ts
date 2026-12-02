import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig, RELEASE_MANIFEST } from '../src/main/config'
import { trayTooltip, widgetIdentity } from '../src/main/identity'

const root = path.join('C:', 'copy')
const manifest = path.join(root, RELEASE_MANIFEST)

describe('role in the config', () => {
  it('is stable when the manifest is at the root, and the frontend port follows the backend', () => {
    const config = loadConfig({ BACKEND_PORT: '8503', FRONTEND_PORT: '8600' }, root, (file) => file === manifest)
    expect(config).toMatchObject({ role: 'stable', repoRoot: root, backendPort: 8503, frontendPort: 8503 })
  })

  it('is dev when there is no manifest, and the frontend port stays its own', () => {
    const config = loadConfig({ BACKEND_PORT: '8510', FRONTEND_PORT: '8511' }, root, () => false)
    expect(config).toMatchObject({ role: 'dev', backendPort: 8510, frontendPort: 8511 })
  })

  it('keeps the default ports for a dev copy with no environment', () => {
    expect(loadConfig({}, root, () => false)).toMatchObject({ backendPort: 8501, frontendPort: 8502 })
  })
})

describe('widget identity per role', () => {
  it('gives a dev widget its own name and userData folder', () => {
    expect(widgetIdentity('dev', 'C:/AppData')).toEqual({
      name: 'Ledger Widget (dev)',
      userData: path.join('C:/AppData', 'Ledger Widget (dev)'),
    })
  })

  it('leaves the stable widget on the default identity', () => {
    expect(widgetIdentity('stable', 'C:/AppData')).toBeNull()
  })
})

describe('tray tooltip per role', () => {
  it('marks the dev copy', () => {
    expect(trayTooltip('dev')).toContain('dev')
  })

  it('shows no mark in stable', () => {
    expect(trayTooltip('stable')).toBe('Ledger live sessions')
  })
})
