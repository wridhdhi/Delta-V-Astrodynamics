import { describe, expect, it } from 'vitest'
import { DEG, MU, R_EARTH } from './constants'
import { Dopri5 } from './dopri'
import { averageOrbit, classicalOf, J2Rails, meanAt, nsFromState, oscAt, stateForMean, type J2Field } from './meanElements'
import { stateFromElements } from './orbit'
import { CRITICAL_INCLINATION, j2Perturbation, J2_EARTH, j2SecularRates, molniyaDesign, sunSyncInclination } from './perturbations'
import type { Vec3 } from './vec3'

const DAY = 86_400
const FIELD: J2Field = { mu: MU, R: R_EARTH, J2: J2_EARTH }
const j2 = j2Perturbation(MU, R_EARTH, J2_EARTH)

/** Direct integration (two-body + J₂, Dopri5 tight) from (r, v) for dt seconds. */
function fly(r: Readonly<Vec3>, v: Readonly<Vec3>, dt: number): { r: Vec3; v: Vec3 } {
  const y = new Float64Array([...r, ...v])
  const pr: Vec3 = [0, 0, 0], pv: Vec3 = [0, 0, 0], a: Vec3 = [0, 0, 0]
  const f = (t: number, s: Float64Array, d: Float64Array) => {
    pr[0] = s[0]!; pr[1] = s[1]!; pr[2] = s[2]!
    pv[0] = s[3]!; pv[1] = s[4]!; pv[2] = s[5]!
    const rr = Math.hypot(pr[0], pr[1], pr[2])
    const k = -MU / rr ** 3
    a[0] = k * pr[0]; a[1] = k * pr[1]; a[2] = k * pr[2]
    j2(pr, pv, t, a)
    d[0] = s[3]!; d[1] = s[4]!; d[2] = s[5]!
    d[3] = a[0]; d[4] = a[1]; d[5] = a[2]
  }
  new Dopri5(6, { rtol: 1e-12, atol: 1e-7 }).integrate(f, 0, y, dt)
  return { r: [y[0]!, y[1]!, y[2]!], v: [y[3]!, y[4]!, y[5]!] }
}

const dist = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function circular(altKm: number, incDeg: number, u = 0) {
  const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
  stateFromElements(R_EARTH + altKm * 1000, 0, incDeg * DEG, 0, 0, u * DEG, MU, r, v)
  return { r, v }
}

describe('mean elements by averaging one revolution', () => {
  it('a 600 km sun-synchronous circle: osculating a swings ≈ ±9 km; the mean is the same from any point of the orbit', () => {
    const inc = sunSyncInclination(R_EARTH + 600e3) / DEG
    const s = circular(600, inc)
    const m0 = averageOrbit(s.r, s.v, 0, FIELD)!
    expect(m0.circular).toBe(true)
    expect(m0.aSwing).toBeGreaterThan(6_000)
    expect(m0.aSwing).toBeLessThan(14_000)
    // Fly a third of an orbit and average again: the mean a and i agree, and the mean Ω moved at Ω̇.
    const later = fly(s.r, s.v, 1_900)
    const m1 = averageOrbit(later.r, later.v, 1_900, FIELD)!
    expect(Math.abs(m1.mean.a - m0.mean.a)).toBeLessThan(30)
    expect(Math.abs(m1.mean.inc - m0.mean.inc) / DEG).toBeLessThan(2e-4)
    const pred = meanAt(m0, 1_900)
    expect(Math.abs(pred.raan - m1.classical.raan) / DEG).toBeLessThan(2e-4)
    // The mean e is the small frozen part, well under the osculating swing.
    expect(Math.hypot(m0.mean.ex, m0.mean.ey)).toBeLessThan(0.002)
  })

  it('the osculating state rebuilt from the table matches the start state (to metres)', () => {
    const s = circular(600, 97.79, 33)
    const m = averageOrbit(s.r, s.v, 100, FIELD)!
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    oscAt(m, 100, r, v)
    expect(dist(r, s.r)).toBeLessThan(5)
    expect(dist(v, s.v)).toBeLessThan(0.01)
  })

  it('a Molniya: osculating a dips > 50 km at perigee; the mean a is the design within the swing', () => {
    const d = molniyaDesign(600e3)
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    stateFromElements(d.a, d.e, CRITICAL_INCLINATION, 0, d.argp, 0, MU, r, v)
    const m = averageOrbit(r, v, 0, FIELD)!
    expect(m.circular).toBe(false)
    expect(m.aSwing).toBeGreaterThan(50_000)
    // Started at perigee with the design's osculating a: the mean sits well above it.
    expect(m.mean.a - d.a).toBeGreaterThan(30_000)
    // ω̇ at the critical inclination is (nearly) zero.
    expect(Math.abs(m.argpDot / DEG) * DAY * 365.25).toBeLessThan(0.3)
  })
})

describe('J₂ rails', () => {
  it('follow direct J₂ integration of a sun-synchronous orbit over 3 days within a few km', () => {
    const s = circular(600, 97.79)
    const rails = new J2Rails(FIELD)
    const r: Vec3 = [...s.r], v: Vec3 = [...s.v]
    let t = 0
    for (let k = 0; k < 30; k++) t += rails.propagate(r, v, t, (3 * DAY) / 30, R_EARTH)
    const truth = fly(s.r, s.v, 3 * DAY)
    expect(dist(r, truth.r)).toBeLessThan(5_000)
  })

  it('a Molniya over 10 days: within tens of km of direct integration at the end', () => {
    const d = molniyaDesign(600e3)
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    stateFromElements(d.a, d.e, CRITICAL_INCLINATION, 0, d.argp, 1, MU, r, v)
    const start = { r: [...r] as Vec3, v: [...v] as Vec3 }
    const rails = new J2Rails(FIELD)
    let t = 0
    for (let k = 0; k < 40; k++) t += rails.propagate(r, v, t, (10 * DAY) / 40, R_EARTH)
    const truth = fly(start.r, start.v, 10 * DAY)
    expect(dist(r, truth.r)).toBeLessThan(50_000)
  })

  it('switching between rails and direct flight at random points does not walk the mean orbit', () => {
    const s = circular(600, 97.79)
    const m0 = averageOrbit(s.r, s.v, 0, FIELD)!
    let r: Vec3 = [...s.r], v: Vec3 = [...s.v]
    let t = 0
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let k = 0; k < 12; k++) {
      // Stepped for a random part of an orbit, then on rails (a fresh averaging each time) for a random span.
      const step = 500 + 4_000 * rand()
      const f = fly(r, v, step)
      r = f.r
      v = f.v
      t += step
      const rails = new J2Rails(FIELD)
      t += rails.propagate(r, v, t, 20_000 + 50_000 * rand(), R_EARTH)
    }
    const m1 = averageOrbit(r, v, t, FIELD)!
    expect(Math.abs(m1.mean.a - m0.mean.a)).toBeLessThan(100)
    expect(Math.abs(Math.hypot(m1.mean.ex, m1.mean.ey) - Math.hypot(m0.mean.ex, m0.mean.ey))).toBeLessThan(2e-4)
    expect(Math.abs(m1.mean.inc - m0.mean.inc) / DEG).toBeLessThan(0.002)
  })

  it('a start on the MEAN 600 km orbit at 97.79° turns its node 360° in a tropical year on rails', () => {
    const inc = sunSyncInclination(R_EARTH + 600e3)
    expect(inc / DEG).toBeCloseTo(97.79, 2)
    // The osculating 600 km circle at the node is ≈ 9 km above its mean orbit: its node turns 0.5% fast.
    const osc = circular(600, inc / DEG)
    const mOsc = averageOrbit(osc.r, osc.v, 0, FIELD)!
    expect((R_EARTH + 600e3 - mOsc.classical.a) / 1000).toBeGreaterThan(5)
    const s = stateForMean(R_EARTH + 600e3, 0, inc, 0, 0, 0, FIELD)
    const m0 = averageOrbit(s.r, s.v, 0, FIELD)!
    expect(Math.abs(m0.classical.a - (R_EARTH + 600e3))).toBeLessThan(1)
    expect(Math.abs(m0.classical.inc - inc) / DEG).toBeLessThan(1e-5)
    const rails = new J2Rails(FIELD)
    const r: Vec3 = [...s.r], v: Vec3 = [...s.v]
    let t = 0
    const year = 365.2421897 * DAY
    for (let k = 0; k < 365; k++) t += rails.propagate(r, v, t, year / 365, R_EARTH)
    const m1 = averageOrbit(r, v, t, FIELD)!
    // The node after the year: back where it started (one whole turn) within 0.01°.
    const off = Math.abs(((m1.classical.raan - m0.classical.raan + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
    expect(off / DEG).toBeLessThan(0.01)
    const rates = j2SecularRates(m0.classical.a, m0.classical.e, m0.classical.inc)
    expect((rates.raanDot / DEG) * DAY).toBeCloseTo(0.9856, 4)
    expect(classicalOf(nsFromState(r, v, MU)).inc / DEG).toBeCloseTo(inc / DEG, 1)
  })
})
