import type { Rect } from './state'

/** How much of the title bar must stay inside a display so it can be grabbed again. */
export const MIN_BAR_VISIBLE = 120

const distanceSquared = (bounds: Rect, area: Rect): number => {
  const dx = Math.max(area.x - (bounds.x + bounds.width), bounds.x - (area.x + area.width), 0)
  const dy = Math.max(area.y - (bounds.y + bounds.height), bounds.y - (area.y + area.height), 0)
  return dx * dx + dy * dy
}

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high)

/**
 * Nudges a dragged window so its title bar stays reachable: the bar's top stays inside the work
 * area nearest the window (vertically), and at least `MIN_BAR_VISIBLE` px of the bar stay inside it
 * horizontally. Returns the position unchanged when it is already reachable.
 */
export function keepTitleBarReachable(
  bounds: Rect,
  workAreas: Rect[],
  barHeight: number,
): { x: number; y: number } {
  const [first, ...others] = workAreas
  if (!first) return { x: bounds.x, y: bounds.y }
  const area = others.reduce((nearest, next) => (distanceSquared(bounds, next) < distanceSquared(bounds, nearest) ? next : nearest), first)
  const visible = Math.min(MIN_BAR_VISIBLE, bounds.width)
  return {
    x: clamp(bounds.x, area.x + visible - bounds.width, area.x + area.width - visible),
    y: clamp(bounds.y, area.y, area.y + area.height - barHeight),
  }
}
