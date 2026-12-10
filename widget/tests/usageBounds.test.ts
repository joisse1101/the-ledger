import { describe, expect, it } from 'vitest'
import { keepTitleBarReachable } from '../src/main/usageBounds'
import type { Rect } from '../src/main/state'

const BAR = 53
const SIZE = { width: 860, height: 680 }
const screen: Rect = { x: 0, y: 0, width: 1920, height: 1040 }
const at = (x: number, y: number): Rect => ({ x, y, ...SIZE })

describe('keepTitleBarReachable', () => {
  it('leaves an already reachable window where it is', () => {
    expect(keepTitleBarReachable(at(300, 120), [screen], BAR)).toEqual({ x: 300, y: 120 })
  })

  it('leaves a window that hangs off the bottom as long as the bar is inside', () => {
    expect(keepTitleBarReachable(at(300, 1040 - BAR), [screen], BAR)).toEqual({ x: 300, y: 1040 - BAR })
  })

  it('pulls a window dragged above the top edge back to the top', () => {
    expect(keepTitleBarReachable(at(300, -200), [screen], BAR)).toEqual({ x: 300, y: 0 })
  })

  it('pulls a window dragged below the bottom edge up so the bar is inside', () => {
    expect(keepTitleBarReachable(at(300, 1000), [screen], BAR)).toEqual({ x: 300, y: 1040 - BAR })
  })

  it('pulls a window dragged past the left edge back so 120 px of the bar show', () => {
    expect(keepTitleBarReachable(at(-800, 100), [screen], BAR)).toEqual({ x: 120 - SIZE.width, y: 100 })
  })

  it('pulls a window dragged past the right edge back so 120 px of the bar show', () => {
    expect(keepTitleBarReachable(at(1900, 100), [screen], BAR)).toEqual({ x: 1920 - 120, y: 100 })
  })

  it('accepts exactly 120 px of the bar on the left and on the right', () => {
    expect(keepTitleBarReachable(at(120 - SIZE.width, 100), [screen], BAR)).toEqual({ x: 120 - SIZE.width, y: 100 })
    expect(keepTitleBarReachable(at(1920 - 120, 100), [screen], BAR)).toEqual({ x: 1920 - 120, y: 100 })
  })

  it('clamps both axes at a corner', () => {
    expect(keepTitleBarReachable(at(3000, -500), [screen], BAR)).toEqual({ x: 1920 - 120, y: 0 })
  })

  describe('with a second display to the right', () => {
    const right: Rect = { x: 1920, y: 0, width: 1280, height: 720 }
    const both = [screen, right]

    it('leaves a window on the second display alone', () => {
      expect(keepTitleBarReachable(at(2200, 50), both, BAR)).toEqual({ x: 2200, y: 50 })
    })

    it('clamps against the second display when the window is nearest to it', () => {
      expect(keepTitleBarReachable(at(3100, 800), both, BAR)).toEqual({ x: 3200 - 120, y: 720 - BAR })
    })

    it('clamps against the first display when the window is nearest to it', () => {
      expect(keepTitleBarReachable(at(-900, 1100), both, BAR)).toEqual({ x: 120 - SIZE.width, y: 1040 - BAR })
    })
  })

  describe('with a display to the left of the primary one', () => {
    const left: Rect = { x: -1280, y: 0, width: 1280, height: 720 }

    it('keeps a window on the left display where it is', () => {
      expect(keepTitleBarReachable(at(-1100, 20), [screen, left], BAR)).toEqual({ x: -1100, y: 20 })
    })
  })

  it('returns the position unchanged when there are no work areas', () => {
    expect(keepTitleBarReachable(at(-5000, -5000), [], BAR)).toEqual({ x: -5000, y: -5000 })
  })
})
