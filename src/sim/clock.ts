/**
 * Fixed-step clock: turns variable frame times into whole sim steps.
 * Time warp multiplies the sim time per frame, so it multiplies the
 * number of fixed steps, never the step size.
 */
import { DT } from './constants'

export class FixedStepClock {
  private acc = 0

  constructor(
    readonly dt = DT,
    /** Longest frame honoured, s; a stalled tab does not cause a burst. */
    readonly maxFrame = 0.1,
  ) {}

  /**
   * Advance by one rendered frame. Calls `step` once per fixed step; returns the count.
   * A step that returns `false` stops the frame there and drops the time left
   * over (a breakpoint pauses on the exact step of its event).
   */
  advance(frameSeconds: number, warp: number, step: (dt: number) => void | boolean): number {
    this.acc += Math.min(Math.max(frameSeconds, 0), this.maxFrame) * warp
    let n = 0
    // Epsilon: 0.1 − 5 × 0.02 is slightly negative in floating point.
    while (this.acc >= this.dt - 1e-9) {
      const go = step(this.dt)
      this.acc -= this.dt
      n++
      if (go === false) {
        this.acc = 0
        break
      }
    }
    return n
  }

  /** Fraction of a step left over, for render interpolation (0..1). */
  get alpha(): number {
    return Math.max(0, this.acc / this.dt)
  }

  reset() {
    this.acc = 0
  }
}
