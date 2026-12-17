import { describe, expect, it } from 'vitest'
import { DEG, MU, R_EARTH } from '@/sim/constants'
import { circularSpeed, elementsFromState, visViva } from '@/sim/orbit'
import type { Vec3 } from '@/sim/vec3'
import {
  apsisPosition,
  directionToDisplay,
  displayRadius,
  predictedPath,
  toDisplay,
  transferToCircularDv,
  withEarthRotation,
} from './flightMath'

const RT = R_EARTH + 200_000
/** State at radius r on the x axis moving along +y (equatorial). */
const at = (r: number, vr: number, vt: number) => elementsFromState([r, 0, 0], [vr, vt, 0])

describe('transferToCircularDv', () => {
  it('is zero on the target circle', () => {
    expect(transferToCircularDv(at(RT, 0, circularSpeed(RT)), RT)).toBeLessThan(0.01)
  })

  it('equals the circularization burn when apoapsis is already at the target', () => {
    // Sub-orbital: Ap 200 km, Pe deep below the surface (like SECO).
    const rp = R_EARTH - 2_000_000
    const a = (rp + RT) / 2
    const va = visViva(RT, a)
    expect(transferToCircularDv(at(RT, 0, va), RT)).toBeCloseTo(circularSpeed(RT) - va, 3)
  })

  it('takes the cheaper apsis when periapsis is above the air', () => {
    // 300 × 200 km orbit to 200 km circular: lower Ap with a burn at Pe.
    const ra = R_EARTH + 300_000
    const a = (RT + ra) / 2
    const expected = visViva(RT, a) - circularSpeed(RT)
    expect(transferToCircularDv(at(RT, 0, visViva(RT, a)), RT)).toBeCloseTo(expected, 3)
  })

  it('is NaN on an escape trajectory', () => {
    expect(transferToCircularDv(at(RT, 0, Math.sqrt((2 * MU) / RT) * 1.1), RT)).toBeNaN()
  })
})

describe('display mapping', () => {
  it('exaggerates altitude only, along the radius', () => {
    expect(displayRadius(R_EARTH + 1000, 5)).toBe(R_EARTH + 5000)
    expect(displayRadius(R_EARTH - 10, 5)).toBe(R_EARTH - 10)
    const p: Vec3 = [0, 0, 0]
    const s = Math.SQRT1_2
    toDisplay([(R_EARTH + 1000) * s, 0, (R_EARTH + 1000) * s], 5, p)
    expect(Math.hypot(...p)).toBeCloseTo(R_EARTH + 5000, 3)
    expect(p[0]).toBeCloseTo(p[2], 6)
  })

  it('steepens a climbing direction by k, out of any plane', () => {
    const out: Vec3 = [0, 0, 0]
    // At (0, 0, R+h): radial = +z. 45° climb toward +x.
    directionToDisplay([0, 0, R_EARTH + 10_000], [Math.SQRT1_2, 0, Math.SQRT1_2], 5, out)
    expect(out[2] / out[0]).toBeGreaterThan(4.9)
    expect(Math.hypot(...out)).toBeCloseTo(1, 9)
  })

  it('turns ground-fixed points with the Earth about z', () => {
    const out: Vec3 = [0, 0, 0]
    withEarthRotation([1, 0, 5], Math.PI / 2, 1, out)
    expect(out[0]).toBeCloseTo(0, 9)
    expect(out[1]).toBeCloseTo(1, 9)
    expect(out[2]).toBe(5)
  })
})

describe('predictedPath', () => {
  it('ends at the surface on a sub-orbital arc', () => {
    const r0 = R_EARTH + 50_000
    const el = at(r0, 1414, 1414)
    const out = new Float64Array(3 * 128)
    const n = predictedPath(el, out)
    expect(n).toBe(128)
    const last = Math.hypot(out[3 * n - 3]!, out[3 * n - 2]!, out[3 * n - 1]!)
    expect(Math.abs(last - R_EARTH)).toBeLessThan(1)
    expect(Math.hypot(out[0]!, out[1]!, out[2]!)).toBeCloseTo(r0, 0)
    // It travels prograde (toward +y from the +x axis).
    expect(Math.atan2(out[3 * n - 2]!, out[3 * n - 3]!)).toBeGreaterThan(0)
  })

  it('closes a full revolution on an inclined orbit and stays in its plane', () => {
    const i = 51.6 * DEG
    const v = circularSpeed(RT)
    const el = elementsFromState([RT, 0, 0], [0, v * Math.cos(i), v * Math.sin(i)])
    const out = new Float64Array(3 * 64)
    const n = predictedPath(el, out)
    expect(Math.hypot(out[3 * n - 3]! - out[0]!, out[3 * n - 2]! - out[1]!, out[3 * n - 1]! - out[2]!)).toBeLessThan(1)
    const maxZ = Math.max(...Array.from({ length: n }, (_, k) => out[3 * k + 2]!))
    expect(maxZ / RT).toBeCloseTo(Math.sin(i), 2)
  })

  it('puts apoapsis opposite periapsis', () => {
    const el = at(RT, 0, visViva(RT, (RT + R_EARTH + 400_000) / 2))
    const pe = apsisPosition(el, 'pe', [0, 0, 0])
    const ap = apsisPosition(el, 'ap', [0, 0, 0])
    expect(Math.hypot(...pe)).toBeCloseTo(RT, -1)
    expect(Math.hypot(...ap)).toBeCloseTo(R_EARTH + 400_000, -1)
    expect(pe[0] * ap[0] + pe[1] * ap[1]).toBeLessThan(0)
  })
})
