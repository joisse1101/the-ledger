// @vitest-environment jsdom
import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mountUsage } from '../src/renderer/usageApp'
import { QUIPS, resetLabel } from '../src/renderer/usageView'

const NOW = new Date(2026, 0, 5, 14, 15).getTime()
const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'usage.html'), 'utf8')

let close: ReturnType<typeof vi.fn>
let draws: number[]

const sliders = () => [...document.querySelectorAll<HTMLInputElement>('.limit input')]
const limits = () => [...document.querySelectorAll<HTMLElement>('.limit')]
const quip = () => document.querySelector('.quip')?.textContent
const drag = (index: number, value: number) => {
  const slider = sliders()[index]!
  slider.value = String(value)
  slider.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
  document.body.innerHTML = new DOMParser().parseFromString(page, 'text/html').body.innerHTML
  close = vi.fn()
  draws = [0, 0.5, 0.2]
  mountUsage(document, { close }, NOW, () => draws.shift() ?? 0)
})

describe('mountUsage', () => {
  it('shows the reset time two hours after it opened', () => {
    expect(document.querySelector('#session-reset')?.textContent).toBe(resetLabel(NOW))
    expect(resetLabel(NOW)).toBe('Resets at 4:15 PM')
  })

  it('shows the static joke content', () => {
    expect(document.querySelector('.resets .head span')?.textContent).toBe('0 available')
    expect(document.querySelector('.disc')?.textContent).toBe('For entertainment purposes only')
    expect(document.querySelector('.wu-main h3')?.textContent).toBe('Your patience levelSuper-human')
    expect(document.querySelector('.wu-title h2')?.textContent).toBe('Settings')
    expect(document.querySelector('.reset-btn')?.getAttribute('aria-disabled')).toBe('true')
    expect([...document.querySelectorAll('.limit strong')].map((n) => n.textContent)).toEqual([
      'Current session',
      'Elbow grease',
      'Heavy lifting',
    ])
  })

  it('paints the starting values with their colour levels', () => {
    expect([...document.querySelectorAll('.pct')].map((n) => n.textContent)).toEqual(['100% used', '95% used', '27% used'])
    expect(limits().map((l) => l.dataset.level)).toEqual(['bad', 'bad', 'ok'])
    expect(sliders().map((s) => s.style.getPropertyValue('--p'))).toEqual(['100%', '95%', '27%'])
  })

  it('follows a drag: label, level and fill', () => {
    drag(2, 75)
    expect(document.querySelectorAll('.pct')[2]?.textContent).toBe('75% used')
    expect(limits()[2]?.dataset.level).toBe('warn')
    expect(sliders()[2]?.style.getPropertyValue('--p')).toBe('75%')

    drag(2, 69)
    expect(limits()[2]?.dataset.level).toBe('ok')
    drag(2, 90)
    expect(limits()[2]?.dataset.level).toBe('bad')
    drag(2, 0)
    expect(document.querySelectorAll('.pct')[2]?.textContent).toBe('0% used')
    expect(limits()[2]?.dataset.level).toBe('ok')
  })

  it('leaves the other bars alone when one is dragged', () => {
    drag(2, 80)
    expect(document.querySelectorAll('.pct')[0]?.textContent).toBe('100% used')
    expect(limits()[0]?.dataset.level).toBe('bad')
  })

  it('shows a quip at first and a different one after each press of Reset for free', () => {
    expect(QUIPS).toContain(quip())
    const first = quip()
    const press = () => document.querySelector<HTMLButtonElement>('.reset-btn')!.click()
    press()
    expect(quip()).not.toBe(first)
    expect(QUIPS).toContain(quip())
    const second = quip()
    press()
    expect(quip()).not.toBe(second)
  })

  it('closes through the bridge from the ×', () => {
    document.querySelector<HTMLButtonElement>('.x')!.click()
    expect(close).toHaveBeenCalledTimes(1)
  })
})
