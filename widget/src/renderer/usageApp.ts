import type { UsageBridge } from '../shared/types'
import { barLevel, pickQuip, QUIPS, resetLabel } from './usageView.js'

const NO_QUIP = -1

const required = <T extends Element>(parent: ParentNode, selector: string): T => {
  const node = parent.querySelector<T>(selector)
  if (!node) throw new Error(`usage page is missing ${selector}`)
  return node
}

/** Keeps one bar's label, colour level and fill in step with its slider. */
const paintLimit = (limit: HTMLElement): void => {
  const slider = required<HTMLInputElement>(limit, 'input[type="range"]')
  const percent = Number(slider.value)
  limit.dataset.level = barLevel(percent)
  slider.style.setProperty('--p', `${percent}%`)
  required<HTMLElement>(limit, '.pct').textContent = `${percent}% used`
}

/**
 * Brings the static usage page to life: the reset time (from `now`), a joke message (from
 * `random`, called again for each press of the reset button), and the sliders, whose label, colour
 * and fill follow their value. Nothing here reads the backend or the network.
 */
export function mountUsage(doc: Document, bridge: UsageBridge, now: number, random: () => number): void {
  required<HTMLElement>(doc, '#session-reset').textContent = resetLabel(now)

  const quip = required<HTMLElement>(doc, '.quip')
  let shown = pickQuip(NO_QUIP, random())
  quip.textContent = QUIPS[shown] ?? ''
  required<HTMLButtonElement>(doc, '.reset-btn').addEventListener('click', () => {
    shown = pickQuip(shown, random())
    quip.textContent = QUIPS[shown] ?? ''
  })

  for (const limit of doc.querySelectorAll<HTMLElement>('.limit')) {
    paintLimit(limit)
    limit.addEventListener('input', () => paintLimit(limit))
  }

  required<HTMLButtonElement>(doc, '.x').addEventListener('click', () => bridge.close())
}
