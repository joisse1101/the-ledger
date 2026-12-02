import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Role } from '../shared/types'

export interface Config {
  repoRoot: string
  /** `stable` when `ledger-release.json` sits at the repo root, else `dev`. */
  role: Role
  backendPort: number
  frontendPort: number
}

/** The file only the release build writes; its presence at the root is what makes a copy stable. */
export const RELEASE_MANIFEST = 'ledger-release.json'

// dist/main/config.js -> widget/dist/main -> repo root is three levels up.
const DEFAULT_ROOT = path.resolve(__dirname, '..', '..', '..')

const portFrom = (value: string | undefined, fallback: number): number => {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback
}

/** Ports come from the environment Start-Widget.ps1 resolves (args, .env, env, defaults). In the
 *  stable copy the backend serves the page, so the frontend port is the backend's. */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  repoRoot: string = DEFAULT_ROOT,
  exists: (file: string) => boolean = fs.existsSync,
): Config {
  const role: Role = exists(path.join(repoRoot, RELEASE_MANIFEST)) ? 'stable' : 'dev'
  const backendPort = portFrom(env.BACKEND_PORT, 8501)
  return {
    repoRoot,
    role,
    backendPort,
    frontendPort: role === 'stable' ? backendPort : portFrom(env.FRONTEND_PORT, 8502),
  }
}
