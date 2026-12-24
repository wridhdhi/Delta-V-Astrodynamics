import { describe, expect, it } from 'vitest'
import { MU, R_EARTH } from './constants'
import { absoluteState, hillFrame, relativeState } from './cw'
import { createNavFilter, hillBlock, measure, navPredict, navUpdate, positionSigma, Rng, twoBodyPhi, velocitySigma, type SensorSpec } from './kalman'
import { propagateKepler, stateFromElements } from './orbit'
import { len3, vec3, type Vec3 } from './vec3'

const SENSOR: SensorSpec = { rangeSigma: 2, rangeFrac: 0.002, angleSigma: 0.002, period: 10, maxRange: 20_000 }

function pair(): { rt: Vec3; vt: Vec3; rc: Vec3; vc: Vec3 } {
  const rt = vec3(), vt = vec3()
  stateFromElements(R_EARTH + 420e3, 0, 0.9, 0.4, 0, 0.3, MU, rt, vt)
  const c = absoluteState({ r: [-600, -5000, 0], v: [0, 1.5 * 0.00113 * 600, 0] }, rt, vt)
  return { rt, vt, rc: c.r, vc: c.v }
}

describe('Seeded noise', () => {
  it('repeats exactly for a seed and has unit variance', () => {
    const a = new Rng(42), b = new Rng(42)
    for (let i = 0; i < 10; i++) expect(a.gauss()).toBe(b.gauss())
    const c = new Rng(7)
    let s = 0, s2 = 0
    const N = 20_000
    for (let i = 0; i < N; i++) {
      const g = c.gauss()
      s += g
      s2 += g * g
    }
    expect(Math.abs(s / N)).toBeLessThan(0.03)
    expect(s2 / N).toBeCloseTo(1, 1)
  })
})

describe('Relative navigation EKF', () => {
  it('the linearised two-body transition matches Kepler for a small offset over 10 s', () => {
    const { rt, vt } = pair()
    const d: Vec3 = [3, -2, 1], dv: Vec3 = [0.01, 0.002, -0.003]
    const a = vec3(), av = vec3(), b = vec3(), bv = vec3()
    propagateKepler(rt, vt, 10, MU, a, av)
    propagateKepler([rt[0] + d[0], rt[1] + d[1], rt[2] + d[2]], [vt[0] + dv[0], vt[1] + dv[1], vt[2] + dv[2]], 10, MU, b, bv)
    const P = twoBodyPhi(rt, 10, MU)
    const x = [...d, ...dv]
    for (let i = 0; i < 3; i++) {
      let s = 0
      for (let j = 0; j < 6; j++) s += P[i * 6 + j]! * x[j]!
      expect(s).toBeCloseTo(b[i]! - a[i]!, 4)
    }
  })

  it('tracking for 10 min shrinks the position error from 300 m to a few metres and the covariance with it', () => {
    let { rt, vt, rc, vc } = pair()
    const rng = new Rng(5)
    const f0 = hillFrame(rt, vt)
    // Start 300 m and 0.3 m/s off along each Hill axis.
    const off = absoluteState({ r: [200, -250, 100], v: [0.1, -0.2, 0.1] }, rt, vt, f0)
    const est = relativeState(off.r, off.v, rt, vt, f0)
    const r0: Vec3 = [rt[0] + (off.r[0] - rt[0]), rt[1] + (off.r[1] - rt[1]), rt[2] + (off.r[2] - rt[2])]
    const nf = createNavFilter(r0, off.v, 0, [300, 300, 300], [0.3, 0.3, 0.3])
    expect(len3(est.r)).toBeGreaterThan(300)
    const sigma0 = positionSigma(nf)
    expect(sigma0).toBeCloseTo(300 * Math.sqrt(3), 6)
    for (let t = 10; t <= 600; t += 10) {
      const a = vec3(), av = vec3(), b = vec3(), bv = vec3()
      propagateKepler(rt, vt, 10, MU, a, av)
      propagateKepler(rc, vc, 10, MU, b, bv)
      ;[rt, vt, rc, vc] = [a, av, b, bv]
      navUpdate(nf, measure(rc, vc, rt, t, SENSOR, rng), rc, vc, SENSOR, MU)
    }
    const err = len3([nf.r[0] - rt[0], nf.r[1] - rt[1], nf.r[2] - rt[2]])
    expect(nf.count).toBe(60)
    expect(err).toBeLessThan(25)
    expect(positionSigma(nf)).toBeLessThan(25)
    expect(velocitySigma(nf)).toBeLessThan(0.05)
    // The error is consistent with the covariance (within 4σ).
    expect(err).toBeLessThan(4 * positionSigma(nf))
    const C = hillBlock(nf, hillFrame(rt, vt), 'r')
    expect(Math.sqrt(C[0]! + C[4]! + C[8]!)).toBeCloseTo(positionSigma(nf), 6)
  })

  it('without measurements the covariance grows: an along-track velocity error becomes position error', () => {
    const { rt, vt } = pair()
    const nf = createNavFilter(rt, vt, 0, [10, 10, 10], [0.05, 0.05, 0.05])
    const s0 = positionSigma(nf)
    navPredict(nf, 1200, MU)
    expect(positionSigma(nf)).toBeGreaterThan(3 * s0)
  })
})
