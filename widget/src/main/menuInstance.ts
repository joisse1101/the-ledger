import type { InstanceInfo, Role } from '../shared/types'

/** The part of the API this needs, so a test can hand in a stub. */
export interface InstanceSource {
  fetchInstance(): Promise<InstanceInfo | null>
  lastInstance(): InstanceInfo | null
}

/**
 * What the menu's version line gets. The role is the widget's own, from its config, so a checkout
 * reads right with the backend down; the backend only adds the version and commit. A copy with no
 * backend answer yet carries none, which the page words as "unknown" (installed) or "not versioned".
 */
export function toMenuInstance(role: Role, seen: InstanceInfo | null): InstanceInfo {
  return { role, version: seen?.version ?? null, commit: seen?.commit ?? null, answered: seen !== null }
}

/**
 * Pushes the version line when the menu opens: the cached value at once, so the line is never
 * empty, then again when the backend has answered. A failed fetch keeps what was cached.
 */
export async function pushMenuInstance(
  role: Role,
  source: InstanceSource,
  send: (instance: InstanceInfo) => void,
): Promise<void> {
  send(toMenuInstance(role, source.lastInstance()))
  const fresh = await source.fetchInstance()
  if (fresh) send(toMenuInstance(role, fresh))
}
