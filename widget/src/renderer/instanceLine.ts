import type { InstanceInfo } from '../shared/types'

/** The menu's version line as words. `state` picks the dot: filled green for an installed copy, an
 *  empty ring for a checkout, green too when the release file could not be read. */
export interface InstanceLine {
  state: 'installed' | 'checkout' | 'unreadable'
  kind: string
  version: string
  tooltip: string
}

const SHORT_COMMIT_LENGTH = 7

/** The release builder writes "1.4.0" without a "v" and "pr-98-425056d" for a PR build: only the first gets one.
 *  The same rule as the web Settings card (the widget imports nothing from web/). */
function displayVersion(version: string): string {
  return /^\d/.test(version) ? `v${version}` : version
}

/** A copy with no release manifest is a checkout; an installed copy with no readable version is "unknown". */
export function describeInstanceLine(instance: InstanceInfo): InstanceLine {
  if (instance.role === 'dev') {
    return {
      state: 'checkout',
      kind: 'Checkout',
      version: 'not versioned',
      tooltip: 'Source checkout, not the installed release',
    }
  }
  if (instance.version === null) {
    if (instance.answered === false) {
      return { state: 'installed', kind: 'Installed', version: 'unknown', tooltip: 'Installed copy, version not read yet' }
    }
    return {
      state: 'unreadable',
      kind: 'Installed',
      version: 'unknown',
      tooltip: 'Installed copy, its release file could not be read',
    }
  }
  const version = displayVersion(instance.version)
  const commit = instance.commit === null ? '' : `, commit ${instance.commit.slice(0, SHORT_COMMIT_LENGTH)}`
  return { state: 'installed', kind: 'Installed', version, tooltip: `Installed copy, ${version}${commit}` }
}
