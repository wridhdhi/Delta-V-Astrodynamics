import { describe, expect, it } from 'vitest'
import { DEG, MU, MU_KM, R_EARTH, R_EARTH_KM } from './constants'
import {
  circularSpeed,
  elementsFromState,
  hohmann,
  launchAzimuth,
  meanFromTrue,
  needDeltaV,
  positionAt,
  propagateKepler,
  solveKepler,
  stateFromElements,
  timeOfFlight,
  trueFromMean,
  visViva,
} from './orbit'
import { Simulation } from './simulation'
import { len3 } from './vec3'
import { buildVehicle, DEFAULT_VEHICLE } from './vehicle'

const GEO_KM = 42_164.17

describe('orbit elements (3D)', () => {
  it('a circular orbit has e = 0 and Ap = Pe', () => {
    const r = R_EARTH + 200_000
    const el = elementsFromState([r, 0, 0], [0, circularSpeed(r), 0])
    expect(el.e).toBeLessThan(1e-12)
    expect(el.apAlt / 1000).toBeCloseTo(200, 6)
    expect(el.peAlt / 1000).toBeCloseTo(200, 6)
    expect(el.period / 60).toBeCloseTo(88.4, 0)
    expect(el.inc).toBeCloseTo(0, 12)
  })

  it('an ellipse at periapsis gives e, Ap and timing', () => {
    const rp = R_EARTH + 200_000
    const ra = R_EARTH + 2_000_000
    const a = (rp + ra) / 2
    const el = elementsFromState([0, rp, 0], [-visViva(rp, a), 0, 0]) // prograde, at periapsis
    expect(el.e).toBeCloseTo((ra - rp) / (ra + rp), 10)
    expect(el.apAlt / 1000).toBeCloseTo(2000, 3)
    expect(el.nu).toBeCloseTo(0, 6)
    expect(el.timeToAp).toBeCloseTo(el.period / 2, 3)
    expect(el.fpa).toBeCloseTo(0, 10)
  })

  it('reads the inclination and node of a tilted orbit, and samples it', () => {
    const r = R_EARTH + 400_000
    const i = 51.6 * DEG
    const v = circularSpeed(r)
    // At the ascending node on +x: velocity tilted north by i.
    const el = elementsFromState([r, 0, 0], [0, v * Math.cos(i), v * Math.sin(i)])
    expect(el.inc / DEG).toBeCloseTo(51.6, 9)
    expect(el.raan).toBeCloseTo(0, 9)
    const top = positionAt(el, el.nu + Math.PI / 2)
    expect(Math.asin(top[2] / len3(top)) / DEG).toBeCloseTo(51.6, 6)
  })

  it('reports an escape trajectory as unbounded', () => {
    const r = R_EARTH + 200_000
    const el = elementsFromState([r, 0, 0], [0, circularSpeed(r) * 1.5, 0])
    expect(el.e).toBeGreaterThan(1)
    expect(el.apAlt).toBe(Infinity)
    expect(el.period).toBe(Infinity)
  })

  it('launch azimuth: due east reaches the latitude, 45° from 28.5° reaches 51.6°', () => {
    expect(launchAzimuth(28.5 * DEG, 28.5 * DEG) / DEG).toBeCloseTo(90, 6)
    expect(launchAzimuth(51.6 * DEG, 28.5 * DEG) / DEG).toBeCloseTo(45.0, 0)
    expect(launchAzimuth(20 * DEG, 28.5 * DEG)).toBeNaN()
  })
})

describe('Hohmann transfer LEO → GEO', () => {
  it('costs 2.46 + 1.48 km/s', () => {
    // Textbook figures round to 0.01 km/s; a 200 km LEO gives 2.455 + 1.477.
    const { dv1, dv2 } = hohmann(R_EARTH_KM + 200, GEO_KM, MU_KM)
    expect(Math.abs(dv1 - 2.46)).toBeLessThan(0.01)
    expect(Math.abs(dv2 - 1.48)).toBeLessThan(0.01)
  })
})

describe('level 1.4 Δv need', () => {
  it('is 9.30 km/s = 7.78 orbit + 1.80 losses − 0.29 spin', () => {
    const need = needDeltaV(200_000, 51.6 * DEG, 1_800)
    // √(μ/r) at 200 km is 7.784 km/s (the brief rounds it to 7.79).
    expect(need.orbit / 1000).toBeCloseTo(7.784, 3)
    expect(need.spin / 1000).toBeCloseTo(0.29, 2)
    expect(need.total / 1000).toBeCloseTo(9.3, 2)
  })
})

describe('integrator', () => {
  it('keeps an inclined 200 km circular orbit within 0.1 km of radius for 5 orbits', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    sim.state.sas = false
    const r0 = R_EARTH + 200_000
    const v = circularSpeed(r0)
    sim.setOrbitState([r0, 0, 0], [0, v * Math.cos(51.6 * DEG), v * Math.sin(51.6 * DEG)])
    const period = 2 * Math.PI * Math.sqrt(r0 ** 3 / MU)
    let maxDev = 0
    while (sim.state.t < 5 * period) {
      sim.step()
      maxDev = Math.max(maxDev, Math.abs(len3(sim.state.r) - r0))
    }
    expect(maxDev).toBeLessThan(100)
    expect(sim.elements().inc / DEG).toBeCloseTo(51.6, 6)
  }, 60_000)
})

describe('Kepler propagation', () => {
  it('solves Kepler\'s equation (Vallado example 2-1: M = 235.4°, e = 0.4 → E = 220.512°)', () => {
    const E = solveKepler(235.4 * DEG, 0.4)
    expect(E / DEG).toBeCloseTo(220.512074, 4)
    for (const e of [0, 0.1, 0.7, 0.95]) {
      for (const M of [0.01, 1, 3, 5.5]) {
        const x = solveKepler(M, e)
        expect(x - e * Math.sin(x)).toBeCloseTo(M, 10)
      }
    }
  })

  it('round-trips true → mean → true anomaly', () => {
    for (const e of [0, 0.05, 0.6]) {
      for (const nu of [0.1, 1.7, 3.2, 6.0]) expect(trueFromMean(meanFromTrue(nu, e), e)).toBeCloseTo(nu, 10)
    }
  })

  it('builds a state from elements that reads back the same elements', () => {
    const a = 7_400e3, e = 0.08, inc = 51.6 * DEG, raan = 40 * DEG, argp = 90 * DEG, nu = 200 * DEG
    const { r, v } = stateFromElements(a, e, inc, raan, argp, nu)
    const el = elementsFromState(r, v)
    expect(el.a).toBeCloseTo(a, 0)
    expect(el.e).toBeCloseTo(e, 9)
    expect(el.inc / DEG).toBeCloseTo(51.6, 9)
    expect(el.raan / DEG).toBeCloseTo(40, 7)
    expect(el.argp / DEG).toBeCloseTo(90, 7)
    expect(el.nu / DEG).toBeCloseTo(200, 7)
    expect(el.argLat / DEG).toBeCloseTo(290, 7)
  })

  it('measures u from the ascending node: 0 there, 90° at the most northern point', () => {
    const r0 = R_EARTH + 200e3, vc = circularSpeed(r0), i = 51.6 * DEG
    const atNode = elementsFromState([r0, 0, 0], [0, vc * Math.cos(i), vc * Math.sin(i)])
    expect(atNode.argLat).toBeCloseTo(0, 9)
    const top = stateFromElements(r0, 0, i, 0, 0, Math.PI / 2)
    expect(top.r[2]).toBeCloseTo(r0 * Math.sin(i), 3)
    expect(elementsFromState(top.r, top.v).argLat / DEG).toBeCloseTo(90, 6)
  })

  it('agrees with the RK4 integrator over half an orbit', () => {
    const { r, v } = stateFromElements(R_EARTH + 800e3, 0.05, 51.6 * DEG, 0, 30 * DEG, 10 * DEG)
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    sim.startInOrbit(r, v)
    const T = elementsFromState(r, v).period
    const steps = Math.round(T / 2 / 0.02)
    for (let k = 0; k < steps; k++) sim.step(0.02)
    const rk: number[] = [0, 0, 0], vk: number[] = [0, 0, 0]
    expect(propagateKepler(r, v, steps * 0.02, MU, rk as never, vk as never)).toBe(true)
    const dr = Math.hypot(rk[0]! - sim.state.r[0], rk[1]! - sim.state.r[1], rk[2]! - sim.state.r[2])
    expect(dr).toBeLessThan(1) // metres, after ~50 minutes
  })

  it('times a pass: Ap is half a period after Pe', () => {
    const a = 7_000e3, e = 0.1
    const T = 2 * Math.PI * Math.sqrt(a ** 3 / MU)
    expect(timeOfFlight(a, e, 0, Math.PI)).toBeCloseTo(T / 2, 6)
    expect(timeOfFlight(a, e, Math.PI, 0)).toBeCloseTo(T / 2, 6)
  })
})