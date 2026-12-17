import { describe, expect, it } from 'vitest'
import { FixedStepClock } from './clock'

describe('FixedStepClock', () => {
  it('runs 50 steps per real second at 1× regardless of frame rate', () => {
    for (const fps of [30, 60, 144]) {
      const clock = new FixedStepClock(0.02)
      let steps = 0
      for (let i = 0; i < fps; i++) steps += clock.advance(1 / fps, 1, () => {})
      expect(Math.abs(steps - 50)).toBeLessThanOrEqual(1)
    }
  })

  it('multiplies steps, not step size, under warp', () => {
    const clock = new FixedStepClock(0.02)
    const sizes = new Set<number>()
    let steps = 0
    for (let i = 0; i < 60; i++) {
      steps += clock.advance(1 / 60, 10, (dt) => {
        sizes.add(dt)
      })
    }
    expect(Math.abs(steps - 500)).toBeLessThanOrEqual(1)
    expect([...sizes]).toEqual([0.02])
  })

  it('stops the frame on the step that returns false and drops the rest', () => {
    const clock = new FixedStepClock(0.02)
    let n = 0
    expect(clock.advance(0.1, 1, () => ++n < 2)).toBe(2)
    expect(clock.alpha).toBe(0)
  })

  it('caps a long stall instead of bursting', () => {
    const clock = new FixedStepClock(0.02, 0.1)
    expect(clock.advance(5, 1, () => {})).toBe(5)
  })
})
