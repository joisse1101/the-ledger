import { describe, expect, it } from 'vitest'
import { barLevel, pickQuip, QUIPS, resetLabel } from '../src/renderer/usageView'

describe('barLevel', () => {
  it.each([
    [0, 'ok'],
    [69, 'ok'],
    [70, 'warn'],
    [89, 'warn'],
    [90, 'bad'],
    [100, 'bad'],
  ] as const)('is %i percent -> %s', (percent, level) => {
    expect(barLevel(percent)).toBe(level)
  })
})

describe('resetLabel', () => {
  // Local-time Dates, so the expectation does not depend on the machine's time zone.
  it('adds two hours within the afternoon', () => {
    expect(resetLabel(new Date(2026, 0, 5, 14, 15))).toBe('Resets at 4:15 PM')
  })

  it('crosses noon into PM', () => {
    expect(resetLabel(new Date(2026, 0, 5, 10, 45))).toBe('Resets at 12:45 PM')
  })

  it('crosses midnight into AM', () => {
    expect(resetLabel(new Date(2026, 0, 5, 23, 30))).toBe('Resets at 1:30 AM')
  })

  it('crosses midnight into 12 AM', () => {
    expect(resetLabel(new Date(2026, 0, 5, 22, 5))).toBe('Resets at 12:05 AM')
  })

  it('accepts a millisecond timestamp', () => {
    const now = new Date(2026, 0, 5, 9, 0)
    expect(resetLabel(now.getTime())).toBe('Resets at 11:00 AM')
  })
})

describe('QUIPS', () => {
  it('holds the 15 canvas messages', () => {
    expect(QUIPS).toHaveLength(15)
    expect(new Set(QUIPS).size).toBe(15)
  })
})

describe('pickQuip', () => {
  it('picks any quip when there is no previous one', () => {
    expect(pickQuip(-1, 0)).toBe(0)
    expect(pickQuip(-1, 0.999999)).toBe(QUIPS.length - 1)
  })

  it('never returns the previous index over many random draws', () => {
    for (let previous = 0; previous < QUIPS.length; previous += 1) {
      for (let step = 0; step < 200; step += 1) {
        const index = pickQuip(previous, step / 200)
        expect(index).not.toBe(previous)
        expect(index).toBeGreaterThanOrEqual(0)
        expect(index).toBeLessThan(QUIPS.length)
      }
    }
  })

  it('reaches every other quip as the random value sweeps [0, 1)', () => {
    const reached = new Set<number>()
    for (let step = 0; step < 1000; step += 1) reached.add(pickQuip(4, step / 1000))
    expect(reached).toEqual(new Set(QUIPS.map((_, i) => i).filter((i) => i !== 4)))
  })
})
